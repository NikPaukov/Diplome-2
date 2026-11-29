import type { Level } from '@stezhka/shared';
import type { ClientSession, Types } from 'mongoose';
import { Mastery } from '../../models/mastery';
import { getSettings } from '../../models/settings';
import { diagnose, guessProbability } from './bkt';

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
