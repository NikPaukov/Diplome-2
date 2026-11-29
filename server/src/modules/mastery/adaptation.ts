// Adaptation rules (thesis 3.5.3, FR-29/30, UC-10). Nothing here changes the course on its own: the system offers,
// the learner decides. The pending offer is never stored: it is derived from module statuses, P(L), the target, the
// remediation job of the module and one flag (`Module.continued`), so it survives a reload and follows a target change.
import { type AdaptationBody, type AdaptationDto, type OfferDto } from '@stezhka/shared';
import type { Types } from 'mongoose';
import { AppError } from '../../lib/http';
import { Course, type CourseDoc } from '../../models/course';
import { GenerationJob } from '../../models/generation-job';
import { Mastery } from '../../models/mastery';
import { Module, type ModuleDoc } from '../../models/module';
import { getSettings } from '../../models/settings';
import { enqueue, isTerminal, retry, toJobDto } from '../jobs/service';

type Objectives = { topic: string }[];

const topicsOf = (objectives: Objectives) => [...new Set(objectives.map((o) => o.topic))];

/** FR-29: topics of a finished module with P(L) < target. Exactly at the target is reached, not weak. */
export const weakTopics = (objectives: Objectives, p: Map<string, number>, target: number) =>
  topicsOf(objectives).filter((t) => (p.get(t) ?? 0) < target);

/** FR-30: every topic of the module (at least one) has P(L) ≥ threshold. */
export const skippable = (objectives: Objectives, p: Map<string, number>, threshold: number) => {
  const topics = topicsOf(objectives);
  return topics.length > 0 && topics.every((t) => (p.get(t) ?? 0) >= threshold);
};

/**
 * The "gate": the course is ready, no module is open and the first module that is neither completed nor skipped
 * (`next`) is locked, or every module is done. In the gate the pending offer is, in this order:
 * 1. the module before `next` (`prev`) was completed, the learner has not continued past it, and
 *    a. its remediation job is queued or running → `reinforcing`;
 *    b. it has no finished remediation and has weak topics → `reinforce` (also after the last module of the course);
 * 2. `next` is a main module whose topics are all ≥ skipThreshold → `skip` (a remediation module is never offered for
 *    skipping: the learner asked for it);
 * 3. otherwise nothing is pending and `next` should open (`open`).
 * `modules` must be the course's modules sorted by order (the course page passes the ones it has already loaded).
 */
export async function deriveOffer(course: CourseDoc, modules?: ModuleDoc[]): Promise<{ offer: OfferDto | null; open?: ModuleDoc }> {
  if (course.status !== 'ready') return { offer: null };
  modules ??= await Module.find({ course: course._id }).sort({ order: 1 });
  const i = modules.findIndex((m) => m.status !== 'completed' && m.status !== 'skipped');
  const next = i < 0 ? undefined : modules[i];
  if (next && next.status !== 'locked') return { offer: null };
  const prev = i < 0 ? modules.at(-1) : modules[i - 1];
  if (!prev && !next) return { offer: null };

  const [settings, rows] = await Promise.all([
    getSettings(),
    Mastery.find({ user: course.owner, course: course._id }, { topic: 1, probability: 1, remediations: 1 }).lean(),
  ]);
  const p = new Map(rows.map((r) => [r.topic, r.probability]));
  const topic = (id: string) => ({ id, title: course.topics.find((t) => t.id === id)?.title ?? id, probability: p.get(id) ?? 0 });

  if (prev?.status === 'completed' && !prev.continued) {
    const job = await GenerationJob.findOne({ course: course._id, type: 'remediation', 'payload.moduleId': prev.id });
    if (job && !isTerminal(job.status)) return { offer: { kind: 'reinforcing', moduleId: prev.id, job: toJobDto(job) } };
    const weak = job?.status === 'done' ? [] : weakTopics(prev.objectives, p, course.targetMastery);
    if (weak.length) {
      const left = (t: string) => (rows.find((r) => r.topic === t)?.remediations ?? 0) < settings.maxRemediationsPerTopic;
      return {
        offer: {
          kind: 'reinforce',
          moduleId: prev.id,
          weakTopics: weak.map(topic),
          target: course.targetMastery,
          // A job stopped by its cost limit continues only on an administrator's decision (jobs.retry).
          canReinforce: job?.status !== 'stopped' && weak.some(left),
          nextModuleId: next?.id,
          lastJob: job ? toJobDto(job) : undefined,
        },
      };
    }
  }
  if (!next) return { offer: null };
  if (next.kind === 'main' && skippable(next.objectives, p, settings.skipThreshold)) {
    return { offer: { kind: 'skip', moduleId: next.id, topics: topicsOf(next.objectives).map(topic), threshold: settings.skipThreshold } };
  }
  return { offer: null, open: next };
}

/**
 * Moves the course on after a module finished, a decision or a target change: opens the next module when no offer is
 * pending, otherwise returns the offer. Also how a course that has just become ready gets its first module.
 */
export async function advance(courseId: Types.ObjectId): Promise<{ offer: OfferDto | null; openedModuleId?: string }> {
  const course = await Course.findById(courseId).orFail();
  const { offer, open } = await deriveOffer(course);
  if (!open) return { offer };
  const opened = await Module.findOneAndUpdate({ _id: open._id, status: 'locked' }, { $set: { status: 'open' } }, { returnDocument: 'after' });
  return { offer: null, openedModuleId: opened?.id };
}

const noOffer = () => new AppError(409, 'NO_SUCH_OFFER', 'There is no such offer for this module now');

/**
 * The learner's answer to the pending offer about `moduleId`. Every action is idempotent: repeating one that has
 * already taken effect (a double click, a retried request) answers with the current state instead of an error.
 * - reinforce: starts the remediation job (generation/remediation.ts), or retries it after a failure;
 * - continue: past the reinforce offer, keeping the weak topics as they are;
 * - skip: the locked module becomes `skipped` and the next one is considered in turn;
 * - take: the module the learner was offered to skip opens normally.
 */
export async function act(course: CourseDoc, userId: Types.ObjectId, { moduleId, action }: AdaptationBody): Promise<AdaptationDto> {
  const { offer } = await deriveOffer(course);
  const about = offer?.moduleId === moduleId ? offer : null;
  const done = (filter: object) => Module.exists({ _id: moduleId, course: course._id, ...filter });

  if (action === 'reinforce') {
    if (about?.kind === 'reinforce') {
      if (!about.canReinforce) throw new AppError(429, 'REMEDIATION_LIMIT_REACHED', 'No reinforcement of these topics is left');
      await startRemediation(course, userId, moduleId, about);
    } else if (about?.kind !== 'reinforcing' && !(await GenerationJob.exists({ course: course._id, type: 'remediation', 'payload.moduleId': moduleId }))) {
      throw noOffer();
    }
  } else if (action === 'continue') {
    if (about?.kind === 'reinforce') await Module.updateOne({ _id: moduleId, status: 'completed' }, { $set: { continued: true } });
    else if (!(await done({ continued: true }))) throw noOffer();
  } else if (about?.kind === 'skip') {
    await Module.updateOne({ _id: moduleId, status: 'locked' }, { $set: { status: action === 'skip' ? 'skipped' : 'open' } });
  } else if (!(await done({ status: action === 'skip' ? 'skipped' : { $in: ['open', 'completed'] } }))) {
    throw noOffer();
  }
  const { offer: now } = await advance(course._id);
  return { targetMastery: course.targetMastery, offer: now };
}

async function startRemediation(course: CourseDoc, userId: Types.ObjectId, moduleId: string, offer: Extract<OfferDto, { kind: 'reinforce' }>) {
  if (offer.lastJob) {
    const job = await GenerationJob.findById(offer.lastJob.id).orFail();
    // A concurrent retry has already queued it.
    await retry(job, false).catch((err) => {
      if (!(err instanceof AppError && err.code === 'JOB_NOT_RETRYABLE')) throw err;
    });
    return;
  }
  const { maxRemediationsPerTopic } = await getSettings();
  const counts = await Mastery.find({ user: course.owner, course: course._id, topic: { $in: offer.weakTopics.map((t) => t.id) } }).lean();
  // Only the weak topics that still have a remediation left are reinforced.
  const topics = counts.filter((m) => m.remediations < maxRemediationsPerTopic).map((m) => m.topic);
  try {
    await enqueue('remediation', { courseId: course._id, userId, payload: { moduleId, topics } });
  } catch (err) {
    // A concurrent "reinforce" created the job first (unique index one_remediation_per_module).
    if ((err as { code?: number }).code !== 11000) throw err;
  }
}

/** FR-29 / 3.5.3: the learner changes the target after creation; a pending offer is derived again from it. */
export async function setTarget(course: CourseDoc, targetMastery: number): Promise<AdaptationDto> {
  await Course.updateOne({ _id: course._id }, { $set: { targetMastery } });
  const { offer } = await advance(course._id);
  return { targetMastery, offer };
}
