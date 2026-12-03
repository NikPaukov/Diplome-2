// Step "topics" (thesis table 3.11, row 1): questionnaire → sub-topics. Prompt and output schema of the step.
import type { Language, Level } from '@stezhka/shared';
import { z } from 'zod';
import type { Types } from 'mongoose';
import { Course, type CourseDoc } from '../../models/course';
import { LearnerProfile } from '../../models/learner-profile';
import { enqueue, register } from '../jobs/service';
import { generate } from '../llm/service';
import { LANGUAGE_NAME, assertIdle, wrongStatus } from './service';

// At least 3: fewer makes per-topic mastery meaningless and cannot spread over the minimum of 3 modules.
// At most 10: the diagnostic asks 2 questions per sub-topic, so it stays within 20 questions (about 10 minutes),
// and even the largest syllabus (15 modules) gives every sub-topic its own objectives.
export const MIN_TOPICS = 3;
export const MAX_TOPICS = 10;

export const TopicsOutput = z.object({
  topics: z.array(z.object({ title: z.string().trim().min(1).max(120) })).min(MIN_TOPICS).max(MAX_TOPICS),
});

export const topicsSystem = (level: Level, language: Language) => `You design personalised self-study courses.
The data blocks hold a learner's questionnaire: the course topic and the learner's goal.
Split the topic into the sub-topics a course must cover so that this learner, starting at the ${level} level, reaches the goal.
Rules:
- Between ${MIN_TOPICS} and ${MAX_TOPICS} sub-topics, ordered from foundational to advanced.
- Each sub-topic is a distinct unit of knowledge that can be checked with test questions; sub-topics do not overlap.
- A title is a short noun phrase of at most 80 characters, without numbering.
- Write the titles in ${LANGUAGE_NAME[language]}.`;

export function validateTopics({ topics }: z.infer<typeof TopicsOutput>): string[] {
  const seen = new Set<string>();
  return topics.flatMap(({ title }, i) => {
    const key = title.toLowerCase();
    if (seen.has(key)) return [`topics.${i}: duplicate title "${title}"`];
    seen.add(key);
    return [];
  });
}

register('topics', async (job, ctx) => {
  const course = await Course.findById(job.course).orFail();
  const profile = await LearnerProfile.findById(course.profile).orFail();
  await ctx.progress(0, 1, 'topics');
  await ctx.step('topics', async () => {
    const { topics } = await generate({
      step: 'topics',
      schema: TopicsOutput,
      system: topicsSystem(profile.level, profile.language),
      data: { topic: profile.topic, goal: profile.goal },
      validate: validateTopics,
      ctx: ctx.llm,
    });
    await Course.updateOne(
      { _id: course._id, status: 'draft' },
      { $set: { topics: topics.map((t, i) => ({ id: `t${i + 1}`, title: t.title })), status: 'sources' } },
    );
  });
  await ctx.progress(1, 1, 'topics');
});

/**
 * (Re)starts extraction for a draft. createCourse enqueues it right after committing the course, so a server stop in
 * between leaves a draft without a job; the wizard offers this then, as the syllabus step does for its job.
 */
export async function startTopics(course: CourseDoc, userId: Types.ObjectId) {
  if (course.status !== 'draft') throw wrongStatus('draft');
  await assertIdle(course._id, 'topics');
  await enqueue('topics', { courseId: course._id, userId });
}
