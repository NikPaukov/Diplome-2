// Job "content" (UC-6, thesis 3.7): for every main module in order — lectures from retrieved fragments, tasks from the
// lecture text, the objective-coverage check with a targeted top-up, and the module summary for the next prompts.
import type { CodeLanguage, ResourceBody } from '@stezhka/shared';
import type { Types } from 'mongoose';
import { logger } from '../../lib/logger';
import { Course, type CourseDoc } from '../../models/course';
import { GenerationJob } from '../../models/generation-job';
import { LearnerProfile } from '../../models/learner-profile';
import { LlmCall } from '../../models/llm-call';
import { Module, type ModuleDoc } from '../../models/module';
import { Resource } from '../../models/resource';
import { type JobContext, enqueue, register, retry } from '../jobs/service';
import { LlmFailed } from '../llm/service';
import { advance } from '../mastery/adaptation';
import { masteryOf } from '../mastery/service';
import { retrieve } from '../sources/service';
import { LECTURE_OBJECTIVES, type ModuleContext, writeLecture } from './lectures';
import { latestJob, wrongStatus } from './service';
import { moduleQuizCounts, writeCode, writeQuiz } from './tasks';

/**
 * Resource order blocks inside a module, so every unit writes to its own fixed slots and a re-run replaces them
 * instead of adding duplicates: lectures, the coverage top-up lecture, tasks, the code task, the top-up tasks.
 */
export const ORDER = { lecture: 0, extraLecture: 50, quiz: 100, code: 200, extraQuiz: 300 } as const;

/** Coverage and cost of one module, stored as the result of its last step for the experiments (NFR-2/6/7/11). */
export type ModuleReport = {
  objectives: number;
  lectured: number;
  checked: number;
  /** Measured from the start of the module in the run that finished it (a resumed module counts only that run). */
  ms: number;
  calls: number;
  retries: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
};

/** Everything but the module part of the prompt context. */
export async function courseContext(course: CourseDoc): Promise<Omit<ModuleContext, 'module' | 'previous'>> {
  const [profile, mastery] = await Promise.all([LearnerProfile.findById(course.profile).orFail(), masteryOf(course.owner, course._id)]);
  return {
    language: course.language,
    level: profile.level,
    targetMastery: course.targetMastery,
    goal: profile.goal,
    topics: course.topics.map(({ id, title }) => ({ id, title })),
    mastery,
  };
}

export const moduleOf = (m: ModuleDoc) => ({
  title: m.title,
  objectives: m.objectives.map(({ id, text, topic }) => ({ id, text, topic })),
});

/** Retrieval query of a lecture (3.5.5): the module title with the texts of the lecture's objectives. */
export const lectureChunks = (courseId: Types.ObjectId, module: ModuleDoc, objectiveIds: string[]) =>
  retrieve(
    String(courseId),
    [module.title, ...module.objectives.filter((o) => objectiveIds.includes(o.id)).map((o) => o.text)].join('\n'),
  );

/** The module's lectures as one Markdown text, the input of the task prompts. */
export async function lectureText(moduleId: Types.ObjectId): Promise<string> {
  const lectures = await Resource.find({ module: moduleId, type: 'lecture' }, { content: 1 }).sort({ order: 1 }).lean();
  return lectures.map((l) => (l.content as { markdown: string }).markdown).join('\n\n---\n\n');
}

/**
 * Derived, not model-written: title, objectives, lecture titles and the bold terms the lectures define. Costs nothing
 * and carries the exact terms, which is what keeps later modules consistent (3.7).
 */
export async function moduleSummary(module: ModuleDoc): Promise<string> {
  const text = await lectureText(module._id);
  const titles = [...text.matchAll(/^#\s+(.+)$/gm)].map((m) => m[1].trim());
  const terms = [...new Set([...text.matchAll(/\*\*([^*\n]{2,80})\*\*/g)].map((m) => m[1].trim()))].slice(0, 40);
  return `"${module.title}". Lectures: ${titles.join('; ')}. Objectives: ${module.objectives.map((o) => o.text).join('; ')}. Terms defined: ${terms.join(', ') || '—'}.`;
}

/** Writes resources into a slot block: what an interrupted earlier attempt left there is replaced (no duplicates). */
export async function saveBlock(module: Pick<ModuleDoc, '_id' | 'course'>, first: number, bodies: (ResourceBody & { objectives: string[] })[], size = 1) {
  await Resource.deleteMany({ module: module._id, order: { $gte: first, $lt: first + Math.max(size, bodies.length) } });
  // create() runs document validation, i.e. the shared content schemas (models/resource.ts)
  await Resource.create(bodies.map((b, i) => ({ course: module.course, module: module._id, order: first + i, ...b })));
}

/** Runs units in parallel but waits for all of them, so no unit is still writing when the job is marked failed. */
async function settle<T>(units: Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(units);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return results.map((r) => (r as PromiseFulfilledResult<T>).value);
}

function groups<T>(items: T[], size: number): T[][] {
  const n = Math.max(1, Math.ceil(items.length / size));
  const per = Math.ceil(items.length / n);
  return Array.from({ length: n }, (_, i) => items.slice(i * per, (i + 1) * per));
}

async function coverage(module: ModuleDoc) {
  const resources = await Resource.find({ module: module._id }, { type: 1, objectives: 1 }).lean();
  const lectured = new Set(resources.filter((r) => r.type === 'lecture').flatMap((r) => r.objectives));
  const checked = new Set(resources.filter((r) => r.type !== 'lecture').flatMap((r) => r.objectives));
  const ids = module.objectives.map((o) => o.id);
  return { ids, lecture: ids.filter((id) => !lectured.has(id)), task: ids.filter((id) => !checked.has(id)) };
}

async function generateModule(module: ModuleDoc, context: ModuleContext, ctx: JobContext, jobId: Types.ObjectId): Promise<ModuleReport> {
  const started = new Date();
  const plan = groups(module.objectives.map((o) => o.id), LECTURE_OBJECTIVES);
  const id = module.id as string;

  const languages = await settle(
    plan.map((objectives, i) =>
      ctx.step(`${id}:lecture:${i + 1}`, async () => {
        const chunks = await lectureChunks(module.course, module, objectives);
        const lecture = await writeLecture({ context, plan, index: i, mustCover: [], chunks, llm: ctx.llm });
        await saveBlock(module, ORDER.lecture + i + 1, [{ type: 'lecture', content: lecture.content, objectives: lecture.objectives }]);
        return lecture.codeLanguage;
      }),
    ),
  );
  // "Programming topic" = a lecture of this module teaches code in a language the browser runner executes.
  const codeLanguage = languages.find((l): l is CodeLanguage => l !== 'none');

  const lectures = await lectureText(module._id);
  const task = { context, lectures, mustCheck: [], llm: ctx.llm };
  await settle([
    ctx.step(`${id}:quiz`, async () => {
      const tasks = await writeQuiz({ ...task, counts: moduleQuizCounts(module.objectives.length), codeLanguage });
      await saveBlock(module, ORDER.quiz + 1, tasks, 99);
      return tasks.length;
    }),
    ...(codeLanguage
      ? [
          ctx.step(`${id}:code`, async () => {
            await saveBlock(module, ORDER.code + 1, [await writeCode({ ...task, language: codeLanguage })]);
            return 1;
          }),
        ]
      : []),
  ]);

  return ctx.step(`${id}:coverage`, async () => {
    // FR-21 / NFR-7: every objective taught by a lecture and checked by a task. Gaps get one targeted top-up each
    // (whose own prompt must cover them, with the usual retries); what is still missing after that is recorded.
    let gaps = await coverage(module);
    try {
      if (gaps.lecture.length) {
        const chunks = await lectureChunks(module.course, module, gaps.lecture);
        const extra = await writeLecture({ context, plan: [gaps.lecture], index: 0, mustCover: gaps.lecture, chunks, llm: ctx.llm });
        await saveBlock(module, ORDER.extraLecture + 1, [{ type: 'lecture', content: extra.content, objectives: extra.objectives }]);
        gaps = await coverage(module);
      }
      if (gaps.task.length) {
        const counts = { mcq: gaps.task.length, multiple: 0, open: 0, practice: 0 };
        const tasks = await writeQuiz({ ...task, lectures: await lectureText(module._id), counts, mustCheck: gaps.task, codeLanguage });
        await saveBlock(module, ORDER.extraQuiz + 1, tasks, 99);
        gaps = await coverage(module);
      }
    } catch (err) {
      if (!(err instanceof LlmFailed)) throw err;
      logger.warn(`Coverage top-up of module ${id} failed, gaps kept: ${err.message}`);
    }
    const [usage] = await LlmCall.aggregate([
      { $match: { job: jobId, createdAt: { $gte: started } } },
      {
        $group: {
          _id: null,
          calls: { $sum: 1 },
          retries: { $sum: { $cond: [{ $gt: ['$attempt', 1] }, 1, 0] } },
          inputTokens: { $sum: '$inputTokens' },
          outputTokens: { $sum: '$outputTokens' },
          cost: { $sum: '$cost' },
        },
      },
    ]);
    const report: ModuleReport = {
      objectives: gaps.ids.length,
      lectured: gaps.ids.length - gaps.lecture.length,
      checked: gaps.ids.length - gaps.task.length,
      ms: Date.now() - started.getTime(),
      calls: usage?.calls ?? 0,
      retries: usage?.retries ?? 0,
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      cost: usage?.cost ?? 0,
    };
    return report;
  });
}

/** Name of a module's last step; done means the module is complete. */
export const moduleDoneStep = (moduleId: string) => `${moduleId}:coverage`;

register('content', async (job, ctx) => {
  const course = await Course.findById(job.course).orFail();
  // Also the way a retried job (by the learner or an administrator) puts a failed course back into generation.
  await Course.updateOne({ _id: course._id, status: { $in: ['approved', 'failed'] } }, { status: 'generating' });
  const modules = await Module.find({ course: course._id, kind: 'main' }).sort({ order: 1 });
  const base = await courseContext(course);
  try {
    const previous: string[] = [];
    for (const [i, module] of modules.entries()) {
      await ctx.progress(i, modules.length, module.id);
      await generateModule(module, { ...base, module: moduleOf(module), previous: [...previous] }, ctx, job._id);
      previous.push(await moduleSummary(module));
    }
    await ctx.progress(modules.length, modules.length);
    await Course.updateOne({ _id: course._id, status: 'generating' }, { status: 'ready' });
    await advance(course._id); // the first module opens, or the learner is offered to skip it (FR-30)
  } catch (err) {
    // Stopped by the cost limit or failed: what is finished stays. A complete first module opens so the learner can
    // start; later modules open only once the course is ready (mastery/adaptation advance), after a retry finishes the rest.
    await Course.updateOne({ _id: course._id, status: 'generating' }, { status: 'failed' });
    const first = modules[0];
    if (first && (await GenerationJob.exists({ _id: job._id, steps: { $elemMatch: { name: moduleDoneStep(first.id), status: 'done' } } }))) {
      await Module.updateOne({ _id: first._id, status: 'locked' }, { status: 'open' });
    }
    throw err;
  }
});

/** A course left `generating` without a job for this long was interrupted between the two writes below. */
const ORPHAN_MS = 30_000;

/**
 * UC-6: approved → generating, and the job. A double click flips the status once and starts one job. A failed course
 * is retried from its first unfinished unit; one stopped by the cost limit only by an administrator (jobs.retry).
 */
export async function startGeneration(course: CourseDoc, userId: Types.ObjectId) {
  if (course.status === 'failed') {
    const job = await latestJob(course._id, 'content');
    if (!job) throw wrongStatus('approved');
    await retry(job, false);
    await Course.updateOne({ _id: course._id, status: 'failed' }, { status: 'generating' });
    return;
  }
  if (course.status === 'generating') {
    const orphan = Date.now() - course.updatedAt.getTime() > ORPHAN_MS && !(await GenerationJob.exists({ course: course._id, type: 'content' }));
    if (orphan) await enqueue('content', { courseId: course._id, userId });
    return;
  }
  if (course.status !== 'approved') throw wrongStatus('approved');
  const flipped = await Course.updateOne({ _id: course._id, status: 'approved' }, { status: 'generating' });
  if (flipped.modifiedCount) await enqueue('content', { courseId: course._id, userId });
}
