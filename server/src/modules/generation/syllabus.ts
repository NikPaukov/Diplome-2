// Step "syllabus" (thesis table 3.11, row 4; 3.5.4): questionnaire, mastery, sub-topics, source summaries → modules
// with objectives. Prompt and output schema of the step, the module-count formulas, then editing and approval.
import type { Language, Level, Settings, SyllabusDto, SyllabusEditBody } from '@stezhka/shared';
import mongoose, { type Types } from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../lib/http';
import { Course, type CourseDoc } from '../../models/course';
import { LearnerProfile } from '../../models/learner-profile';
import { Module } from '../../models/module';
import { getSettings } from '../../models/settings';
import { enqueue, register } from '../jobs/service';
import { generate } from '../llm/service';
import { masteryOf } from '../mastery/service';
import { summaries } from '../sources/service';
import { LANGUAGE_NAME, assertIdle, wrongStatus } from './service';

export const MIN_MODULES = 3;
export const MAX_MODULES = 15;
const MAX_OBJECTIVES = 6;

/** Formula 3.6: modules that fit the learner's time, N_time = ⌊h·w / t_m⌋. */
export const timeModules = (hoursPerWeek: number, weeks: number, moduleHours: number) =>
  Math.floor((hoursPerWeek * weeks) / moduleHours);

/** Formula 3.7: N = max(3, min(N_time, N_topic, 15)). */
export const moduleCount = (nTime: number, nTopic: number) => Math.max(MIN_MODULES, Math.min(nTime, nTopic, MAX_MODULES));

export const SyllabusOutput = z.object({
  nTopic: z.number().int().min(1).max(50),
  modules: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        hours: z.number().positive(),
        objectives: z
          .array(z.object({ text: z.string().trim().min(1).max(500), topic: z.string() }))
          .min(1)
          .max(MAX_OBJECTIVES),
      }),
    )
    .min(MIN_MODULES)
    .max(MAX_MODULES),
  dropped: z.array(z.object({ topic: z.string(), reason: z.string().trim().min(1) })),
});
type SyllabusOutput = z.infer<typeof SyllabusOutput>;

type Budget = { hoursPerWeek: number; weeks: number; moduleHours: number; nTime: number };

export const syllabusSystem = (level: Level, language: Language, targetMastery: number, b: Budget) => `You plan a personalised self-study course as a sequence of modules.
The data blocks hold the course topic, the learner's goal, the sub-topics as JSON objects with "id", "title" and "mastery" (the estimated probability, 0 to 1, that the learner already knows the sub-topic), short descriptions of the approved sources, and possibly the previous version of the syllabus with the learner's comment on it.
The learner starts at the ${level} level and aims at a mastery of ${targetMastery} in every sub-topic.
Time budget: ${b.hoursPerWeek} hours a week for ${b.weeks} weeks, ${b.hoursPerWeek * b.weeks} hours in total; a module takes about ${b.moduleHours} hours, so N_time = ${b.nTime} modules fit.
Steps:
1. Estimate nTopic: how many modules of about ${b.moduleHours} hours this learner needs to reach the goal from the current mastery, ignoring the time budget.
2. Produce exactly N = max(${MIN_MODULES}, min(${b.nTime}, nTopic, ${MAX_MODULES})) modules, each building on the previous ones.
3. Each module has a short title, estimated hours and 1 to ${MAX_OBJECTIVES} learning objectives. An objective is one concrete, checkable statement of what the learner will be able to do, starting with a verb, and refers to exactly one sub-topic by its id in "topic".
4. Every sub-topic id is covered by at least one objective or listed in "dropped" with a short reason (the learner already masters it, or it matters least for the goal and does not fit the time). Never invent sub-topic ids.
5. Spend less time on sub-topics the learner already masters and more on weak ones; the module hours add up to at most ${b.hoursPerWeek * b.weeks}.
6. If sources are given, follow their scope and terminology where it serves the goal.
7. If a previous version and a comment are given, revise the previous version as the comment asks while keeping every rule above.
Write titles, objectives and reasons in ${LANGUAGE_NAME[language]}.`;

export function validateSyllabus(v: SyllabusOutput, topicIds: string[], b: Budget): string[] {
  const errors: string[] = [];
  const n = moduleCount(b.nTime, v.nTopic);
  if (v.modules.length !== n) errors.push(`expected exactly ${n} modules = max(3, min(${b.nTime}, nTopic=${v.nTopic}, 15)), got ${v.modules.length}`);
  const covered = new Set<string>();
  v.modules.forEach((m, i) =>
    m.objectives.forEach((o, j) => {
      if (topicIds.includes(o.topic)) covered.add(o.topic);
      else errors.push(`modules.${i}.objectives.${j}: unknown sub-topic id "${o.topic}"`);
    }),
  );
  const dropped = new Set(v.dropped.map((d) => d.topic));
  for (const id of dropped) {
    if (!topicIds.includes(id)) errors.push(`dropped: unknown sub-topic id "${id}"`);
    else if (covered.has(id)) errors.push(`dropped: sub-topic "${id}" is covered by objectives, do not list it as dropped`);
  }
  for (const id of topicIds) if (!covered.has(id) && !dropped.has(id)) errors.push(`sub-topic "${id}" is neither covered nor dropped`);
  const hours = v.modules.reduce((sum, m) => sum + m.hours, 0);
  if (hours > b.hoursPerWeek * b.weeks) errors.push(`module hours add up to ${hours}, more than the ${b.hoursPerWeek * b.weeks} available`);
  return errors;
}

/** Course.syllabus until approval turns it into Module documents. */
export type StoredSyllabus = Omit<SyllabusDto, 'regenerationsLeft'> & { regenerations: number };

export const toSyllabusDto = ({ regenerations, ...s }: StoredSyllabus, settings: Settings): SyllabusDto => ({
  ...s,
  regenerationsLeft: Math.max(0, settings.maxSyllabusRegenerations - regenerations),
});

register('syllabus', async (job, ctx) => {
  const course = await Course.findById(job.course).orFail();
  const [profile, settings, mastery, sources] = await Promise.all([
    LearnerProfile.findById(course.profile).orFail(),
    getSettings(),
    masteryOf(course.owner, course._id),
    summaries(course.id),
  ]);
  const budget = {
    hoursPerWeek: profile.hoursPerWeek,
    weeks: profile.weeks,
    moduleHours: settings.moduleHours,
    nTime: timeModules(profile.hoursPerWeek, profile.weeks, settings.moduleHours),
  };
  const topicIds = course.topics.map((t) => t.id);
  const previous = course.syllabus as StoredSyllabus | undefined;
  const comment = (job.payload as { comment?: string } | undefined)?.comment;
  const data: Record<string, string> = {
    topic: profile.topic,
    goal: profile.goal,
    topics: JSON.stringify(
      course.topics.map(({ id, title }) => ({
        id,
        title,
        mastery: Math.round((mastery.find((m) => m.topic === id)?.probability ?? 0) * 100) / 100,
      })),
    ),
    sources: sources.length ? JSON.stringify(sources.map(({ title, summary }) => ({ title, summary }))) : 'No sources were approved.',
  };
  if (previous) {
    data.previous = JSON.stringify(previous.modules.map(({ title, objectives }) => ({ title, objectives: objectives.map(({ text, topic }) => ({ text, topic })) })));
    if (comment) data.comment = comment;
  }

  await ctx.progress(0, 1, 'syllabus');
  await ctx.step('syllabus', async () => {
    const out = await generate({
      step: 'syllabus',
      schema: SyllabusOutput,
      system: syllabusSystem(profile.level, profile.language, course.targetMastery, budget),
      data,
      validate: (v) => validateSyllabus(v, topicIds, budget),
      ctx: ctx.llm,
    });
    let objective = 0;
    const syllabus: StoredSyllabus = {
      nTime: budget.nTime,
      nTopic: out.nTopic,
      n: moduleCount(budget.nTime, out.nTopic),
      fits: out.nTopic <= budget.nTime,
      modules: out.modules.map((m, i) => ({
        id: `m${i + 1}`,
        title: m.title,
        hours: m.hours,
        objectives: m.objectives.map((o) => ({ id: `o${++objective}`, text: o.text, topic: o.topic })),
      })),
      dropped: out.dropped,
      // Edits and regeneration requests are refused while this job runs, so the counter read above is current.
      regenerations: previous?.regenerations ?? 0,
    };
    await Course.updateOne({ _id: course._id, status: 'syllabus' }, { $set: { syllabus } });
  });
  await ctx.progress(1, 1, 'syllabus');
});

/** Generates the syllabus again (FR-15); with an existing one it is a regeneration and counts against the limit. */
export async function requestSyllabus(course: CourseDoc, userId: Types.ObjectId, comment?: string) {
  if (course.status !== 'syllabus') throw wrongStatus('syllabus');
  await assertIdle(course._id, 'syllabus');
  if (course.syllabus) {
    const { maxSyllabusRegenerations: limit } = await getSettings();
    const counted = await Course.updateOne(
      { _id: course._id, status: 'syllabus', 'syllabus.regenerations': { $lt: limit } },
      { $inc: { 'syllabus.regenerations': 1 } },
    );
    if (!counted.modifiedCount) throw new AppError(429, 'SYLLABUS_REGENERATION_LIMIT', 'No syllabus regenerations left', { limit });
  }
  await enqueue('syllabus', { courseId: course._id, userId, payload: comment ? { comment } : undefined });
}

/** Learner edit (UC-5 alt 7a): rename, reorder and remove modules, reword objectives. */
export async function editSyllabus(course: CourseDoc, body: SyllabusEditBody) {
  if (course.status !== 'syllabus') throw wrongStatus('syllabus');
  const current = course.syllabus as StoredSyllabus | undefined;
  if (!current) throw new AppError(409, 'SYLLABUS_NOT_READY', 'The syllabus has not been generated');
  await assertIdle(course._id, 'syllabus');
  const invalid = (message: string) => new AppError(400, 'INVALID_SYLLABUS_EDIT', message);
  if (new Set(body.modules.map((m) => m.id)).size !== body.modules.length) throw invalid('Modules repeat');
  const modules = body.modules.map((edit) => {
    const module = current.modules.find((m) => m.id === edit.id);
    if (!module) throw invalid(`Unknown module ${edit.id}`);
    const ids = module.objectives.map((o) => o.id);
    if (edit.objectives.length !== ids.length || !edit.objectives.every((o) => ids.includes(o.id))) {
      throw invalid(`Objectives of ${edit.id} can be reworded, not added or removed`);
    }
    return {
      ...module,
      title: edit.title,
      objectives: module.objectives.map((o) => ({ ...o, text: edit.objectives.find((e) => e.id === o.id)!.text })),
    };
  });
  await Course.updateOne({ _id: course._id, status: 'syllabus' }, { $set: { 'syllabus.modules': modules } });
}

/** UC-5 step 7: the syllabus becomes Module documents in one transaction; the course is then `approved`. */
export async function approveSyllabus(course: CourseDoc) {
  if (course.status !== 'syllabus') throw wrongStatus('syllabus');
  if (!course.syllabus) throw new AppError(409, 'SYLLABUS_NOT_READY', 'The syllabus has not been generated');
  await assertIdle(course._id, 'syllabus');
  await mongoose.connection.transaction(async (session) => {
    // The status filter makes a repeated or concurrent approval find nothing, so modules are created exactly once.
    const approved = await Course.findOneAndUpdate(
      { _id: course._id, status: 'syllabus' },
      { $set: { status: 'approved' } },
      { session, returnDocument: 'after' },
    );
    if (!approved) throw wrongStatus('syllabus');
    const { modules } = approved.syllabus as StoredSyllabus;
    await Module.insertMany(
      modules.map((m, i) => ({ course: approved._id, order: i + 1, title: m.title, objectives: m.objectives, kind: 'main' })),
      { session },
    );
  });
}
