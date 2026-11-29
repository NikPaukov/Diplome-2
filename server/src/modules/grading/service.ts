import {
  type AttemptDto,
  type AttemptResultDto,
  CodeAnswerBody,
  type CodeContent,
  McqAnswerBody,
  type McqContent,
  type ModuleFinishedDto,
  type OpenContent,
  type Page,
  type PracticeContent,
  ReadBody,
  TextAnswerBody,
} from '@stezhka/shared';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { AppError, validate } from '../../lib/http';
import { logger } from '../../lib/logger';
import { Attempt } from '../../models/attempt';
import type { CourseDoc } from '../../models/course';
import { Module, type ModuleDoc } from '../../models/module';
import { Resource, type ResourceDoc } from '../../models/resource';
import { getSettings } from '../../models/settings';
import { LlmFailed } from '../llm/service';
import { advance } from '../mastery/adaptation';
import { updateMastery } from '../mastery/service';
import { gradeAnswer } from './grader';

type Id = Types.ObjectId;
type AttemptLike = {
  _id: Id;
  resource: Id;
  status: 'pending' | 'graded';
  score?: number | null;
  answer: AttemptDto['answer'];
  feedback?: AttemptDto['feedback'] | null;
  createdAt: Date;
};

/** A grading call that exceeds this is abandoned and the answer stays pending (tests shorten it). */
export const grading = { timeoutMs: 120_000 };

export function toAttemptDto(a: AttemptLike): AttemptDto {
  return {
    id: String(a._id),
    resourceId: String(a.resource),
    status: a.status,
    score: a.score ?? undefined,
    answer: a.answer,
    feedback: a.feedback ?? undefined,
    createdAt: a.createdAt.toISOString(),
  };
}

/**
 * Progress (FR-27), 0..1 = done resources / all resources of the course or module, where a resource is done when it
 * is a lecture marked read or a task with at least one graded attempt; resources of a skipped module count as done.
 * Course progress takes the resources of main modules only: a remediation module is extra material the learner asked
 * for, so adding one does not push the course back, and the bar measures the same base course everywhere.
 */
export function progress(resources: { _id: Id; module: Id }[], graded: Set<string>, skipped: Set<string>): number {
  if (!resources.length) return 0;
  return resources.filter((r) => graded.has(String(r._id)) || skipped.has(String(r.module))).length / resources.length;
}

/** `progress()` for a page of courses in three queries (home page cards). */
export async function progressByCourse(userId: Id, courseIds: Id[]): Promise<Map<string, number>> {
  const [resources, modules, graded] = await Promise.all([
    Resource.find({ course: { $in: courseIds } }, { course: 1, module: 1 }).lean(),
    Module.find({ course: { $in: courseIds } }, { status: 1, kind: 1 }).lean(),
    Attempt.distinct('resource', { course: { $in: courseIds }, user: userId, status: 'graded' }),
  ]);
  const gradedSet = new Set(graded.map(String));
  const skippedSet = new Set(modules.filter((m) => m.status === 'skipped').map((m) => String(m._id)));
  const main = new Set(modules.filter((m) => m.kind === 'main').map((m) => String(m._id)));
  return new Map(
    courseIds.map((id) => [
      String(id),
      progress(resources.filter((r) => r.course.equals(id) && main.has(String(r.module))), gradedSet, skippedSet),
    ]),
  );
}

export type AttemptSummary = { latest: AttemptLike; graded: number; best: number };

/** Per resource of the course: the latest attempt, the number of graded attempts and the best score (one query). */
export async function attemptSummaries(userId: Id, courseId: Id): Promise<Map<string, AttemptSummary>> {
  const rows = await Attempt.aggregate<AttemptSummary & { _id: Id }>([
    { $match: { course: courseId, user: userId } },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: '$resource',
        latest: { $first: '$$ROOT' },
        graded: { $sum: { $cond: [{ $eq: ['$status', 'graded'] }, 1, 0] } },
        best: { $max: { $ifNull: ['$score', 0] } },
      },
    },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

/** The resource if it belongs to the course and its module is not locked. */
async function getTask(course: CourseDoc, resourceId: string): Promise<ResourceDoc> {
  const resource = /^[0-9a-f]{24}$/i.test(resourceId) ? await Resource.findOne({ _id: resourceId, course: course._id }) : null;
  if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
  const module = await Module.findById(resource.module, { status: 1 }).orFail();
  if (module.status === 'locked') throw new AppError(403, 'MODULE_LOCKED', 'Finish the previous modules first');
  return resource;
}

const invalid = (message: string) => new AppError(400, 'VALIDATION_ERROR', message);

/**
 * Stores an attempt (FR-24 – FR-26). Lectures, MCQs and code are graded here at once; open and practice answers by the
 * model, and if that fails the answer stays `pending` and can be sent again without losing it or spending a try.
 */
export async function submitAttempt(course: CourseDoc, resourceId: string, userId: Id, body: unknown): Promise<AttemptResultDto> {
  const resource = await getTask(course, resourceId);
  const base = { user: userId, course: course._id, resource: resource._id };
  let attempt: AttemptLike;
  switch (resource.type) {
    case 'lecture': {
      validate(ReadBody, body);
      // Idempotent: reading a lecture twice keeps one record.
      attempt = await Attempt.findOneAndUpdate(
        { ...base, 'answer.read': true },
        { $setOnInsert: { status: 'graded', score: 1 } },
        { upsert: true, returnDocument: 'after' },
      ).orFail();
      break;
    }
    case 'mcq': {
      const content = resource.content as McqContent;
      const selected = [...validate(McqAnswerBody, body).selected].sort((a, b) => a - b);
      if (selected.some((i) => i >= content.options.length) || new Set(selected).size !== selected.length) {
        throw invalid('selected must hold distinct option indexes');
      }
      if (!content.multiple && selected.length !== 1) throw invalid('Exactly one option must be selected');
      // All or nothing: P(G) for multiple-answer questions is the small fixed bktGuess (3.5.1), which presumes a
      // fully correct selection; partial credit at passScore would count half-right selections as correct in BKT.
      const right = selected.length === content.correct.length && content.correct.every((i) => selected.includes(i));
      attempt = await saveGraded(resource, (session) => Attempt.create([{ ...base, answer: { selected }, score: right ? 1 : 0, status: 'graded' }], { session }));
      break;
    }
    case 'code': {
      const content = resource.content as CodeContent;
      const sub = validate(CodeAnswerBody, body);
      checkCodeSubmission(sub, content);
      const feedback = {
        passed: sub.passed,
        total: sub.total,
        tests: content.tests.map((t, i) => ({ name: t.name, hidden: t.hidden, passed: sub.tests[i]?.passed ?? false })),
      };
      attempt = await saveGraded(resource, (session) =>
        Attempt.create([{ ...base, answer: { code: sub.code }, score: sub.score, feedback, status: 'graded' }], { session }),
      );
      break;
    }
    default: {
      const text = validate(TextAnswerBody, body).text;
      const graded = await gradeText(course, resource, userId, text);
      if (graded.status === 'pending') return { attempt: toAttemptDto(graded) };
      attempt = graded;
    }
  }
  return { attempt: toAttemptDto(attempt), moduleFinished: await finishModuleIfDone(course, resource.module, userId) };
}

/** Stores a graded attempt and its mastery update (FR-28) in one transaction: both happen, exactly once, or neither. */
async function saveGraded(resource: ResourceDoc, write: (session: ClientSession) => Promise<AttemptLike[] | AttemptLike | null>) {
  return mongoose.connection.transaction(async (session) => {
    const written = await write(session);
    const attempt = (Array.isArray(written) ? written[0] : written)!;
    await updateMastery(resource, attempt as AttemptLike & { user: Id; course: Id }, session);
    return attempt;
  });
}

/** The runner's report must agree with itself and with the task (its tests run in the browser, FR-26 / 3.2.4). */
export function checkCodeSubmission(sub: CodeAnswerBody, content: CodeContent) {
  const total = content.tests.length;
  if (sub.total !== total) throw invalid(`total must be ${total}, the number of the task's tests`);
  if (sub.tests.length > total) throw invalid('More test results than tests');
  if (sub.tests.some((t, i) => t.name !== content.tests[i].name)) throw invalid('Test results must follow the task tests in order');
  if (sub.passed !== sub.tests.filter((t) => t.passed).length) throw invalid('passed does not match the test results');
  if (Math.abs(sub.score - sub.passed / total) > 1e-9) throw invalid('score must equal passed / total');
}

async function gradeText(course: CourseDoc, resource: ResourceDoc, userId: Id, text: string): Promise<AttemptLike> {
  const { maxGradingsPerTask } = await getSettings();
  const used = await Attempt.countDocuments({ user: userId, resource: resource._id, status: 'graded' });
  if (used >= maxGradingsPerTask) {
    throw new AppError(429, 'GRADING_LIMIT_REACHED', 'No gradings of this task are left', { limit: maxGradingsPerTask });
  }

  // Take the learner's pending answer (or create it) and mark it as being graded, in one step: a second submit while
  // a grading is in flight finds it locked, tries to insert another pending answer and hits the unique index.
  const now = Date.now();
  let pending;
  try {
    pending = await Attempt.findOneAndUpdate(
      { user: userId, resource: resource._id, status: 'pending', gradingUntil: { $not: { $gt: new Date(now) } } },
      { $set: { answer: { text }, gradingUntil: new Date(now + grading.timeoutMs + 30_000) }, $setOnInsert: { course: course._id } },
      { upsert: true, returnDocument: 'after' },
    ).orFail();
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new AppError(409, 'GRADING_IN_PROGRESS', 'This answer is being graded');
    throw err;
  }

  const content = resource.content as OpenContent | PracticeContent;
  let result;
  try {
    result = await withTimeout(
      gradeAnswer(
        { task: 'question' in content ? content.question : content.statement, rubric: content.rubric, answer: text, language: course.language },
        { userId, courseId: course._id },
      ),
      grading.timeoutMs,
    );
  } catch (err) {
    await Attempt.updateOne({ _id: pending._id }, { $unset: { gradingUntil: 1 } });
    if (!(err instanceof LlmFailed || err instanceof GradingTimeout)) throw err;
    logger.warn(`Grading of attempt ${pending.id} failed, kept as pending: ${err.message}`);
    return pending;
  }
  return saveGraded(resource, (session) =>
    Attempt.findOneAndUpdate(
      { _id: pending._id },
      { $set: { status: 'graded', score: result.score, feedback: result.feedback }, $unset: { gradingUntil: 1 } },
      { returnDocument: 'after', session },
    ).orFail(),
  );
}

class GradingTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GradingTimeout(`Grading took longer than ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function listAttempts(course: CourseDoc, resourceId: string, userId: Id, page: number, limit: number): Promise<Page<AttemptDto>> {
  const resource = await getTask(course, resourceId);
  const filter = { user: userId, resource: resource._id };
  const [items, total] = await Promise.all([
    Attempt.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<AttemptLike[]>(),
    Attempt.countDocuments(filter),
  ]);
  return { items: items.map(toAttemptDto), total, page, limit };
}

/** UC-7: a module is finished when every task in it has a graded attempt (a module without tasks: every lecture read). */
async function finishModuleIfDone(course: CourseDoc, moduleId: Id, userId: Id): Promise<ModuleFinishedDto | undefined> {
  const resources = await Resource.find({ module: moduleId }, { type: 1 }).lean();
  const tasks = resources.filter((r) => r.type !== 'lecture');
  const required = (tasks.length ? tasks : resources).map((r) => r._id);
  const done = await Attempt.distinct('resource', { user: userId, resource: { $in: required }, status: 'graded' });
  if (done.length < required.length) return undefined;
  // Only the open → completed transition triggers the hook, so retries and concurrent requests trigger it once.
  const module = await Module.findOneAndUpdate({ _id: moduleId, status: 'open' }, { $set: { status: 'completed' } }, { returnDocument: 'after' });
  return module ? onModuleFinished(course, module) : undefined;
}

/**
 * "Module finished → what next" (UC-10): the module is evaluated (modules/mastery/adaptation.ts). With no weak topics
 * and no skip offer the next module opens; otherwise the offer comes back and nothing opens until the learner decides.
 */
export async function onModuleFinished(course: CourseDoc, module: ModuleDoc): Promise<ModuleFinishedDto> {
  const { offer, openedModuleId } = await advance(course._id);
  return { moduleId: module.id, openedModuleId, offer: offer ?? undefined };
}
