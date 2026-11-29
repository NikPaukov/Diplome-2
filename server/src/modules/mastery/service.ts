import type { Level, MasteryDto } from '@stezhka/shared';
import type { ClientSession, Types } from 'mongoose';
import { Attempt } from '../../models/attempt';
import { Mastery } from '../../models/mastery';
import { Module } from '../../models/module';
import type { ResourceDoc } from '../../models/resource';
import { getSettings } from '../../models/settings';
import { diagnose, guessProbability, isCorrect, learn, posterior } from './bkt';

type Id = Types.ObjectId | string;
export type DiagnosticAnswer = { topic: string; correct: boolean; options: number };

/**
 * Creates the Mastery documents of a course (3.5.2): the self-assessment prior per topic, updated by the topic's
 * diagnostic answers in order (none when the diagnostic was skipped). Each answer is one history entry.
 * Fails on the unique index if the course already has them, which aborts the caller's transaction.
 */
export async function setInitialMastery(
  { userId, courseId, topics, level, answers }: { userId: Id; courseId: Id; topics: string[]; level: Level; answers: DiagnosticAnswer[] },
  session: ClientSession,
) {
  const { initialMastery, bktSlip } = await getSettings();
  const at = new Date();
  const docs = topics.map((topic) => {
    const mine = answers.filter((a) => a.topic === topic);
    const trace = diagnose(
      initialMastery[level],
      mine.map((a) => ({ correct: a.correct, guess: guessProbability({ type: 'mcq', multiple: false, options: a.options }, 0) })),
      bktSlip,
    );
    return {
      user: userId,
      course: courseId,
      topic,
      probability: trace.at(-1) ?? initialMastery[level],
      history: trace.map((probability, i) => ({ at, score: mine[i].correct ? 1 : 0, probability })),
    };
  });
  await Mastery.insertMany(docs, { session });
}

export async function masteryOf(userId: Id, courseId: Id) {
  const rows = await Mastery.find({ user: userId, course: courseId }, { topic: 1, probability: 1 }).lean();
  return rows.map((r) => ({ topic: r.topic, probability: r.probability }));
}

/** Changes per topic sent to the course page (FR-27); the full history stays in the database. */
export const HISTORY_SHOWN = 10;

/** The mastery panel: P(L) and the latest changes per topic, in one query. */
export async function masteryPanel(userId: Id, courseId: Id): Promise<MasteryDto[]> {
  const rows = await Mastery.find({ user: userId, course: courseId }, { topic: 1, probability: 1, history: { $slice: -HISTORY_SHOWN } }).lean();
  return rows.map((r) => ({
    topic: r.topic,
    probability: r.probability,
    history: r.history.map((h) => ({
      at: h.at.toISOString(),
      resourceId: h.resource ? String(h.resource) : undefined,
      score: h.score ?? undefined,
      correct: h.correct ?? undefined,
      probability: h.probability,
    })),
  }));
}

/** Topic ids a task checks: its objectives mapped through its module's objectives (each objective has one topic). */
export function taskTopics(objectives: string[], moduleObjectives: { id: string; topic: string }[]): string[] {
  return [...new Set(objectives.flatMap((id) => moduleObjectives.filter((o) => o.id === id).map((o) => o.topic)))];
}

type GradedAttempt = { _id: Types.ObjectId; user: Types.ObjectId; course: Types.ObjectId; score?: number | null };

/**
 * FR-28, formulas 3.2–3.5: one graded task attempt updates P(L) of every topic the task checks. Call it inside the
 * transaction that stores the graded attempt, so the two commit together and the update happens exactly once.
 *
 * Rules (thesis 3.5.1):
 * - Several topics: each topic of the task gets the full update from the same observation, as if the task measured
 *   that topic alone; a task is not "a quarter" right per topic, and splitting the evidence has no basis in BKT.
 * - Repeated attempts: attempts update mastery until the task has been answered correctly once (s ≥ passScore); later
 *   attempts are stored but change nothing. Without this a learner could click the revealed MCQ answer again and
 *   again and drive P(L) towards 1; with it a task adds at most one correct observation, and wrong → right after
 *   seeing the answer still ends lower than right at the first try.
 * Concurrent attempts on one task are serialised by the transaction: both write the same Mastery documents, so the
 * later one is retried by the driver and then sees the earlier correct attempt.
 */
export async function updateMastery(resource: ResourceDoc, attempt: GradedAttempt, session: ClientSession) {
  if (resource.type === 'lecture') return; // a read mark is not evidence of knowledge
  const settings = await getSettings();
  const module = await Module.findById(resource.module, { objectives: 1 }).session(session).lean().orFail();
  const topics = taskTopics(resource.objectives, module.objectives);
  if (!topics.length) return;
  const solved = await Attempt.exists({
    user: attempt.user,
    resource: resource._id,
    status: 'graded',
    score: { $gte: settings.passScore },
    _id: { $ne: attempt._id },
  }).session(session);
  if (solved) return;

  const score = attempt.score ?? 0;
  const correct = isCorrect(score, settings.passScore);
  const content = resource.content as { multiple?: boolean; options?: unknown[] };
  const guess = guessProbability(
    resource.type === 'mcq' ? { type: 'mcq', multiple: !!content.multiple, options: content.options?.length ?? 0 } : { type: resource.type },
    settings.bktGuess,
  );
  const at = new Date();
  const rows = await Mastery.find({ user: attempt.user, course: attempt.course, topic: { $in: topics } }).session(session);
  // Sequential on purpose: operations of one transaction must not run concurrently.
  for (const row of rows) {
    const probability = learn(posterior(row.probability, correct, settings.bktSlip, guess), settings.bktTransit);
    await Mastery.updateOne(
      { _id: row._id },
      { $set: { probability }, $push: { history: { at, resource: resource._id, attempt: attempt._id, score, correct, probability } } },
      { session },
    );
  }
}
