import { EventEmitter } from 'node:events';
import type { JobDto } from '@stezhka/shared';
import type { Types, UpdateQuery } from 'mongoose';
import { AppError } from '../../lib/http';
import { logger } from '../../lib/logger';
import { GenerationJob, type GenerationJobDoc } from '../../models/generation-job';
import { getSettings } from '../../models/settings';
import type { UserDoc } from '../../models/user';
import { CostLimitExceeded, type LlmCtx } from '../llm/service';

export type JobType = GenerationJobDoc['type'];

export type JobContext = {
  /**
   * Runs one durable unit of work. A step already done (e.g. before a crash or a failed attempt) is skipped and its
   * stored result returned, so the result must be small and JSON-serialisable (ids, not documents). Names are unique per job.
   */
  step<T>(name: string, fn: () => Promise<T>): Promise<T>;
  progress(done: number, total: number, label?: string): Promise<void>;
  /** Pass as `ctx` to llm.generate: attributes calls and cost to this job. */
  llm: LlmCtx;
};
export type JobHandler = (job: GenerationJobDoc, ctx: JobContext) => Promise<void>;

const handlers = new Map<JobType, JobHandler>();
const waiting: string[] = [];
let running = 0;

/** Emits the job DTO under the job id after every change of status, step or progress. */
export const jobEvents = new EventEmitter().setMaxListeners(0);

const finishedListeners: ((job: GenerationJobDoc) => unknown)[] = [];

/**
 * `listener` is called once each time a job run ends in `done`, `stopped` or `failed` (also for jobs resumed on boot),
 * with the job as saved. It is not awaited: it never delays the queue, and its errors are only logged.
 */
export function onJobFinished(listener: (job: GenerationJobDoc) => unknown) {
  finishedListeners.push(listener);
}

const TERMINAL = new Set<JobDto['status']>(['done', 'stopped', 'failed']);
export const isTerminal = (status: JobDto['status']) => TERMINAL.has(status);

/** Called once per type at module load, before `resumeJobs` runs on boot. */
export function register(type: JobType, handler: JobHandler) {
  handlers.set(type, handler);
}

export async function enqueue(
  type: JobType,
  { courseId, userId, payload }: { courseId: Types.ObjectId | string; userId: Types.ObjectId | string; payload?: unknown },
): Promise<GenerationJobDoc> {
  if (!handlers.has(type)) throw new Error(`No handler registered for job type ${type}`);
  const { costLimitUsd } = await getSettings();
  const job = await GenerationJob.create({ course: courseId, user: userId, type, payload, costLimit: costLimitUsd });
  schedule(job.id);
  return job;
}

/** On boot: jobs interrupted by a stop or crash continue from their first unfinished step (NFR-13). */
export async function resumeJobs(): Promise<number> {
  const jobs = await GenerationJob.find({ status: { $in: ['queued', 'running'] } }, { _id: 1 }).sort({ createdAt: 1 });
  for (const job of jobs) schedule(job.id);
  return jobs.length;
}

/** The job if `user` started it or is an admin; 404 otherwise. */
export async function getJobFor(user: UserDoc, jobId: string): Promise<GenerationJobDoc> {
  const job = /^[0-9a-f]{24}$/i.test(jobId) ? await GenerationJob.findById(jobId) : null;
  if (!job || (user.role !== 'admin' && !job.user?.equals(user._id))) throw new AppError(404, 'JOB_NOT_FOUND', 'Job not found');
  return job;
}

/**
 * Re-runs a failed or stopped job from its first unfinished step. A job stopped by its cost limit continues only on
 * an administrator's decision, which grants it another `costLimitUsd` on top of what it has spent.
 */
export async function retry(job: GenerationJobDoc, byAdmin: boolean): Promise<GenerationJobDoc> {
  if (job.status !== 'failed' && job.status !== 'stopped') {
    throw new AppError(409, 'JOB_NOT_RETRYABLE', 'Only a stopped or failed job can be retried');
  }
  if (job.status === 'stopped' && !byAdmin) {
    throw new AppError(403, 'COST_LIMIT_RETRY_FORBIDDEN', 'Only an administrator can continue a job stopped by its cost limit');
  }
  const $set: Record<string, unknown> = { status: 'queued' };
  if (job.status === 'stopped') $set.costLimit = job.cost + (await getSettings()).costLimitUsd;
  const updated = await update(job.id, { $set, $unset: { error: 1 } }, { status: job.status });
  if (!updated) throw new AppError(409, 'JOB_NOT_RETRYABLE', 'The job has changed; reload it');
  schedule(job.id);
  return updated;
}

function schedule(id: string) {
  waiting.push(id);
  void pump();
}

// ponytail: in-process queue for one server; a broker replaces this function if the server is ever scaled out (thesis 3.2.2).
async function pump() {
  const { maxConcurrentJobs } = await getSettings();
  while (running < maxConcurrentJobs && waiting.length) {
    const id = waiting.shift()!;
    running++;
    run(id)
      .catch((err) => logger.error(`Job ${id} crashed the runner: ${err?.stack ?? err}`))
      .finally(() => {
        running--;
        void pump();
      });
  }
}

async function run(id: string) {
  const job = await update(id, { $set: { status: 'running' }, $unset: { error: 1 } }, { status: { $in: ['queued', 'running'] } });
  if (!job) return; // deleted with its course, or no longer runnable
  let outcome: { status: 'done' | 'stopped' | 'failed'; error?: string };
  try {
    const handler = handlers.get(job.type);
    if (!handler) throw new Error(`No handler registered for job type ${job.type}`);
    await handler(job, context(job));
    outcome = { status: 'done' };
  } catch (err) {
    const status = err instanceof CostLimitExceeded ? 'stopped' : 'failed';
    if (status === 'failed') logger.warn(`Job ${id} (${job.type}) failed: ${err instanceof Error ? err.message : err}`);
    outcome = { status, error: err instanceof Error ? err.message : String(err) };
  }
  // Only the run that moves the job out of `running` announces it, so listeners hear of each finish once.
  const finished = await update(id, { $set: outcome }, { status: 'running' });
  if (finished) {
    for (const listener of finishedListeners) {
      Promise.resolve()
        .then(() => listener(finished))
        .catch((err) => logger.error(`Listener of job ${id} failed: ${err?.stack ?? err}`));
    }
  }
}

function context(job: GenerationJobDoc): JobContext {
  const id = job.id;
  return {
    llm: { userId: job.user!, courseId: job.course, jobId: job._id },
    async step(name, fn) {
      const known = job.steps.find((s) => s.name === name);
      if (known?.status === 'done') return known.result;
      const started = known
        ? await update(id, { $set: { 'steps.$.status': 'running' }, $unset: { 'steps.$.error': 1 }, $inc: { 'steps.$.attempts': 1 } }, { 'steps.name': name })
        : await update(id, { $push: { steps: { name, status: 'running', attempts: 1 } } });
      if (!started) throw new Error('The job no longer exists');
      try {
        const result = await fn();
        await update(id, { $set: { 'steps.$.status': 'done', 'steps.$.result': result } }, { 'steps.name': name });
        return result;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        await update(id, { $set: { 'steps.$.status': 'failed', 'steps.$.error': error } }, { 'steps.name': name });
        throw err;
      }
    },
    async progress(done, total, label) {
      await update(id, { $set: { progress: { done, total, label } } });
    },
  };
}

/** Atomic change of one job; announces the new state to SSE listeners. */
async function update(id: string, change: UpdateQuery<GenerationJobDoc>, filter: Record<string, unknown> = {}) {
  const job = await GenerationJob.findOneAndUpdate({ _id: id, ...filter }, change, { returnDocument: 'after' });
  if (job) jobEvents.emit(id, toJobDto(job));
  return job;
}

export function toJobDto(job: GenerationJobDoc): JobDto {
  return {
    id: job.id,
    courseId: String(job.course),
    type: job.type,
    status: job.status,
    steps: job.steps.map((s) => ({ name: s.name, status: s.status, attempts: s.attempts, error: s.error ?? undefined })),
    progress: job.progress
      ? { done: job.progress.done ?? 0, total: job.progress.total ?? 0, label: job.progress.label ?? undefined }
      : undefined,
    cost: job.cost,
    costLimit: job.costLimit,
    error: job.error ?? undefined,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}
