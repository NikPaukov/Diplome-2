// Job "regenerate" (UC-12, FR-22): one lecture or task written again with the learner's comment, checked by the same
// rules as in generation, replacing the old content with version + 1.
import { type CodeContent, type LectureContent, type RegenerationDto, ResourceBody } from '@stezhka/shared';
import mongoose, { type Types } from 'mongoose';
import { AppError } from '../../lib/http';
import { Attempt } from '../../models/attempt';
import { Course, type CourseDoc } from '../../models/course';
import { Explanation } from '../../models/explanation';
import { GenerationJob } from '../../models/generation-job';
import { Module } from '../../models/module';
import { Resource, type ResourceDoc } from '../../models/resource';
import { getSettings } from '../../models/settings';
import { enqueue, register, toJobDto } from '../jobs/service';
import { courseContext, lectureChunks, lectureText, moduleOf, moduleSummary } from './content';
import { writeLecture } from './lectures';
import { wrongStatus } from './service';
import { writeCode, writeQuiz } from './tasks';

type Payload = { resourceId: string; version: number; comment: string };

async function getResource(course: CourseDoc, resourceId: string): Promise<ResourceDoc> {
  const resource = /^[0-9a-f]{24}$/i.test(resourceId) ? await Resource.findOne({ _id: resourceId, course: course._id }) : null;
  if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
  return resource;
}

const latestFor = (course: CourseDoc, resourceId: string) =>
  GenerationJob.findOne({ course: course._id, type: 'regenerate', 'payload.resourceId': resourceId }).sort({ _id: -1 });

/** Regenerations used = version − 1, so the limit needs no counter of its own. */
const left = (resource: ResourceDoc, limit: number) => Math.max(0, limit - (resource.version - 1));

export async function regenerationState(course: CourseDoc, resourceId: string): Promise<RegenerationDto> {
  const resource = await getResource(course, resourceId);
  const [{ maxRegenerationsPerResource: limit }, job] = await Promise.all([getSettings(), latestFor(course, resource.id)]);
  return { left: left(resource, limit), limit, job: job ? toJobDto(job) : null };
}

export async function requestRegeneration(course: CourseDoc, resourceId: string, userId: Types.ObjectId, comment: string): Promise<RegenerationDto> {
  if (course.status !== 'ready') throw wrongStatus('ready');
  const resource = await getResource(course, resourceId);
  const latest = await latestFor(course, resource.id);
  if (latest && (latest.status === 'queued' || latest.status === 'running')) {
    throw new AppError(409, 'JOB_IN_PROGRESS', 'This resource is already being regenerated');
  }
  const { maxRegenerationsPerResource: limit } = await getSettings();
  if (!left(resource, limit)) throw new AppError(429, 'REGENERATION_LIMIT_REACHED', 'No regenerations of this resource are left', { limit });
  const payload: Payload = { resourceId: resource.id, version: resource.version, comment };
  const job = await enqueue('regenerate', { courseId: course._id, userId, payload });
  return { left: left(resource, limit), limit, job: toJobDto(job) };
}

register('regenerate', async (job, ctx) => {
  const { resourceId, version, comment } = job.payload as Payload;
  await ctx.step('regenerate', async () => {
    const resource = await Resource.findOne({ _id: resourceId, version });
    if (!resource) return false; // deleted, or already replaced by this job before a crash
    const [course, module] = await Promise.all([Course.findById(resource.course).orFail(), Module.findById(resource.module).orFail()]);
    const earlier = await Module.find({ course: course._id, kind: 'main', order: { $lt: module.order } }).sort({ order: 1 });
    const context = { ...(await courseContext(course)), module: moduleOf(module), previous: await Promise.all(earlier.map(moduleSummary)) };
    const mustCheck = resource.objectives;

    let next: { body: ResourceBody; objectives: string[] };
    if (resource.type === 'lecture') {
      const content = resource.content as LectureContent;
      const chunks = await lectureChunks(course._id, module, resource.objectives); // re-retrieved: same grounding rules
      const lecture = await writeLecture({
        context,
        plan: [resource.objectives],
        index: 0,
        mustCover: resource.objectives,
        chunks,
        regenerate: { markdown: content.markdown, comment },
        llm: ctx.llm,
      });
      next = { body: { type: 'lecture', content: lecture.content }, objectives: lecture.objectives };
    } else {
      // The task is written from the module's lectures as they are now; the model sees the old version and the comment.
      const task = { context, lectures: await lectureText(module._id), mustCheck, regenerate: { current: JSON.stringify(resource.content), comment }, llm: ctx.llm };
      const [body] =
        resource.type === 'code'
          ? [await writeCode({ ...task, language: (resource.content as CodeContent).language })]
          : await writeQuiz({
              ...task,
              counts: { mcq: +(resource.type === 'mcq'), multiple: 0, open: +(resource.type === 'open'), practice: +(resource.type === 'practice') },
            });
      const { objectives, ...rest } = body;
      next = { body: rest as ResourceBody, objectives };
    }

    const { content } = ResourceBody.parse(next.body); // updateOne below skips the model's save-time validation
    await mongoose.connection.transaction(async (session) => {
      const replaced = await Resource.updateOne(
        { _id: resource._id, version },
        { $set: { content, objectives: next.objectives }, $inc: { version: 1 } },
        { session },
      );
      // Attempts, read marks and explanations refer to the old content (option indexes, test names, rubric, text):
      // they go with it.
      if (replaced.modifiedCount) {
        await Attempt.deleteMany({ resource: resource._id }, { session });
        await Explanation.deleteMany({ resource: resource._id }, { session });
      }
    });
    return true;
  });
});
