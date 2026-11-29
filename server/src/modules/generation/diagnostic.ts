// Step "diagnostic" (thesis table 3.10, row 3; 3.5.2): sub-topics + self-assessed level → single-choice questions.
// Prompt and output schema of the step, then taking, grading and skipping the test.
import type { DiagnosticAnswersBody, DiagnosticQuestionDto, Language, Level } from '@stezhka/shared';
import mongoose, { type Types } from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../lib/http';
import { Course, type CourseDoc } from '../../models/course';
import { LearnerProfile } from '../../models/learner-profile';
import { enqueue, register } from '../jobs/service';
import { generate } from '../llm/service';
import { type DiagnosticAnswer, setInitialMastery } from '../mastery/service';
import { MAX_TOPICS } from './topics';
import { LANGUAGE_NAME, assertIdle, wrongStatus } from './service';

export const QUESTIONS_PER_TOPIC = 2;
const MAX_PER_TOPIC = 3;

export const DiagnosticOutput = z.object({
  questions: z
    .array(
      z.object({
        topic: z.string(),
        question: z.string().trim().min(1),
        options: z.array(z.object({ text: z.string().trim().min(1), correct: z.boolean() })).min(3).max(5),
      }),
    )
    .min(1)
    .max(MAX_TOPICS * MAX_PER_TOPIC),
});
type DiagnosticOutput = z.infer<typeof DiagnosticOutput>;

export const diagnosticSystem = (level: Level, language: Language) => `You write a short diagnostic test that measures what a learner already knows before a course starts.
The data blocks hold the course topic and its sub-topics as JSON objects with "id" and "title".
Rules:
- For every sub-topic write ${QUESTIONS_PER_TOPIC} single-choice questions and set "topic" to the sub-topic's id exactly as given.
- Each question has 4 options, exactly one of them correct (correct: true); the others are plausible but clearly wrong for someone who knows the material.
- The learner rates themselves as ${level}: one question per sub-topic checks the basics, the other checks understanding a level above.
- Questions are self-contained, test understanding rather than trivia, and never hint at the answer; vary the position of the correct option.
- Write the questions and options in ${LANGUAGE_NAME[language]}.`;

export function validateDiagnostic({ questions }: DiagnosticOutput, topicIds: string[]): string[] {
  const errors: string[] = [];
  questions.forEach((q, i) => {
    if (!topicIds.includes(q.topic)) errors.push(`questions.${i}: unknown sub-topic id "${q.topic}"`);
    const correct = q.options.filter((o) => o.correct).length;
    if (correct !== 1) errors.push(`questions.${i}: exactly one option must be correct, found ${correct}`);
    if (new Set(q.options.map((o) => o.text.toLowerCase())).size !== q.options.length) errors.push(`questions.${i}: options repeat`);
  });
  for (const id of topicIds) {
    const n = questions.filter((q) => q.topic === id).length;
    if (n === 0) errors.push(`sub-topic "${id}" has no questions`);
    if (n > MAX_PER_TOPIC) errors.push(`sub-topic "${id}" has ${n} questions, at most ${MAX_PER_TOPIC} allowed`);
  }
  return errors;
}

/** Course.diagnostic. Correct options never leave the server before grading. */
export type StoredDiagnostic = {
  questions: { id: string; topic: string; question: string; options: string[]; correct: number }[];
  answers?: Record<string, number | null>;
};

export const toQuestionDtos = (d: StoredDiagnostic): DiagnosticQuestionDto[] =>
  d.questions.map(({ id, topic, question, options }) => ({ id, topic, question, options }));

register('diagnostic', async (job, ctx) => {
  const course = await Course.findById(job.course).orFail();
  const profile = await LearnerProfile.findById(course.profile).orFail();
  const topicIds = course.topics.map((t) => t.id);
  await ctx.progress(0, 1, 'questions');
  await ctx.step('questions', async () => {
    const { questions } = await generate({
      step: 'diagnostic',
      schema: DiagnosticOutput,
      system: diagnosticSystem(profile.level, profile.language),
      data: { topic: profile.topic, topics: JSON.stringify(course.topics.map(({ id, title }) => ({ id, title }))) },
      validate: (v) => validateDiagnostic(v, topicIds),
      ctx: ctx.llm,
    });
    // Grouped by sub-topic in course order, so the test reads topic by topic.
    const ordered = topicIds.flatMap((id) => questions.filter((q) => q.topic === id));
    const diagnostic: StoredDiagnostic = {
      questions: ordered.map((q, i) => ({
        id: `q${i + 1}`,
        topic: q.topic,
        question: q.question,
        options: q.options.map((o) => o.text),
        correct: q.options.findIndex((o) => o.correct),
      })),
    };
    await Course.updateOne({ _id: course._id, status: 'diagnostic' }, { $set: { diagnostic } });
  });
  await ctx.progress(1, 1, 'questions');
});

/** UC-4 step 1: the learner starts the diagnostic; the questions are generated in the background. */
export async function startDiagnostic(course: CourseDoc, userId: Types.ObjectId) {
  if (course.status !== 'diagnostic') throw wrongStatus('diagnostic');
  if (course.diagnostic) throw new AppError(409, 'DIAGNOSTIC_EXISTS', 'The diagnostic test has already been generated');
  await assertIdle(course._id, 'diagnostic');
  // ponytail: two simultaneous starts can both pass this check; the UI disables the button, a unique job index would close it.
  await enqueue('diagnostic', { courseId: course._id, userId });
}

/** Grades the test on the server and sets the initial mastery (formulas 3.2 / 3.3). */
export async function submitDiagnostic(course: CourseDoc, userId: Types.ObjectId, { answers }: DiagnosticAnswersBody) {
  if (course.status !== 'diagnostic') throw wrongStatus('diagnostic');
  const stored = course.diagnostic as StoredDiagnostic | undefined;
  if (!stored) throw new AppError(409, 'DIAGNOSTIC_NOT_READY', 'The diagnostic test has not been generated');
  for (const [id, option] of Object.entries(answers)) {
    const q = stored.questions.find((x) => x.id === id);
    if (!q || (option !== null && option >= q.options.length)) {
      throw new AppError(400, 'VALIDATION_ERROR', `Invalid answer for question ${id}`);
    }
  }
  const graded = stored.questions.map((q) => ({ topic: q.topic, correct: answers[q.id] === q.correct, options: q.options.length }));
  await finish(course, userId, graded, { 'diagnostic.answers': answers });
}

/** UC-4 alt 1a: priors from the self-assessment only. */
export async function skipDiagnostic(course: CourseDoc, userId: Types.ObjectId) {
  if (course.status !== 'diagnostic') throw wrongStatus('diagnostic');
  await finish(course, userId, [], {});
}

async function finish(course: CourseDoc, userId: Types.ObjectId, answers: DiagnosticAnswer[], $set: Record<string, unknown>) {
  const profile = await LearnerProfile.findById(course.profile).orFail();
  await mongoose.connection.transaction(async (session) => {
    const moved = await Course.updateOne({ _id: course._id, status: 'diagnostic' }, { $set: { ...$set, status: 'syllabus' } }, { session });
    if (!moved.modifiedCount) throw wrongStatus('diagnostic');
    await setInitialMastery(
      { userId, courseId: course._id, topics: course.topics.map((t) => t.id), level: profile.level, answers },
      session,
    );
  });
  await enqueue('syllabus', { courseId: course._id, userId });
}
