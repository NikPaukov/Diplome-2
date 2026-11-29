import { type CourseDto, type LectureContent, type ReferenceDto, type CourseStatus, type CourseSummaryDto, DRAFT_ONLY_FIELDS, type Page, type Questionnaire, type QuestionnairePatch } from '@stezhka/shared';
import mongoose, { type Types } from 'mongoose';
import { AppError } from '../../lib/http';
import { Attempt } from '../../models/attempt';
import { Chunk } from '../../models/chunk';
import { Course, type CourseDoc } from '../../models/course';
import { Explanation } from '../../models/explanation';
import { GenerationJob } from '../../models/generation-job';
import { LearnerProfile } from '../../models/learner-profile';
import { Mastery } from '../../models/mastery';
import { Module } from '../../models/module';
import { Resource, type ResourceDoc } from '../../models/resource';
import { getSettings } from '../../models/settings';
import { SourceDocument } from '../../models/source-document';
import { attemptSummaries, progress, progressByCourse } from '../grading/service';
import { enqueue } from '../jobs/service';
import { deriveOffer } from '../mastery/adaptation';
import { masteryPanel } from '../mastery/service';
import { courseBaseDto, toCourseDto, toModuleDto, toResourceDto } from './dto';

/** The course if `userId` owns it; otherwise 404, so other learners cannot probe for ids (FR-2). */
export async function getOwnedCourse(userId: Types.ObjectId, courseId: string): Promise<CourseDoc> {
  const course = /^[0-9a-f]{24}$/i.test(courseId) ? await Course.findOne({ _id: courseId, owner: userId }) : null;
  if (!course) throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
  return course;
}

async function countByCourse(model: mongoose.Model<any>, ids: Types.ObjectId[], match: object): Promise<Map<string, number>> {
  const rows: { _id: Types.ObjectId; n: number }[] = await model.aggregate([
    { $match: { course: { $in: ids }, ...match } },
    { $group: { _id: '$course', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

export async function listCourses(userId: Types.ObjectId, page: number, limit: number): Promise<Page<CourseSummaryDto>> {
  const filter = { owner: userId };
  const [courses, total] = await Promise.all([
    Course.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Course.countDocuments(filter),
  ]);
  const ids = courses.map((c) => c._id);
  const [modules, progress, main] = await Promise.all([
    countByCourse(Module, ids, {}),
    progressByCourse(userId, ids),
    Module.find({ course: { $in: ids }, kind: 'main' }, { course: 1, title: 1, status: 1 }).sort({ order: 1 }),
  ]);
  const items = courses.map((c) => ({
    ...courseBaseDto(c),
    moduleCount: modules.get(c.id) ?? 0,
    progress: progress.get(c.id) ?? 0,
    copied: !!c.sourceCourse,
    route: main.filter((m) => m.course.equals(c._id)).map((m) => ({ title: m.title, status: m.status })),
  }));
  return { items, total, page, limit };
}

/** The course page (FR-23, FR-27): modules, resources with the learner's latest attempts, progress and mastery. */
export async function getCourseDto(course: CourseDoc, userId: Types.ObjectId): Promise<CourseDto> {
  const [modules, resources, summaries, mastery, settings] = await Promise.all([
    Module.find({ course: course._id }).sort({ order: 1 }),
    Resource.find({ course: course._id }).sort({ order: 1 }),
    attemptSummaries(userId, course._id),
    masteryPanel(userId, course._id),
    getSettings(),
  ]);
  const references = await resolveReferences(course._id, resources);
  const graded = new Set([...summaries].filter(([, s]) => s.graded > 0).map(([id]) => id));
  const skipped = new Set(modules.filter((m) => m.status === 'skipped').map((m) => m.id as string));
  const dto = (r: ResourceDoc) => toResourceDto(r, summaries.get(r.id), settings.maxGradingsPerTask, references.get(r.id));
  const main = new Set(modules.filter((m) => m.kind === 'main').map((m) => m.id as string));
  const { offer } = await deriveOffer(course, modules); // no query unless the course waits for a decision
  return toCourseDto(
    course,
    modules.map((m) => {
      const own = resources.filter((r) => r.module.equals(m._id));
      return toModuleDto(m, own.map(dto), progress(own, graded, skipped));
    }),
    { progress: progress(resources.filter((r) => main.has(String(r.module))), graded, skipped), mastery, offer },
  );
}

const EXCERPT_CHARS = 600;

/** `[n]` markers of every lecture → source title, URL and chunk excerpt, in two queries for the whole course. */
async function resolveReferences(courseId: Types.ObjectId, resources: ResourceDoc[]): Promise<Map<string, ReferenceDto[]>> {
  const lectures = resources.filter((r) => r.type === 'lecture');
  const citations = (r: ResourceDoc) => (r.content as LectureContent).citations;
  const chunkIds = lectures.flatMap((r) => citations(r).map((c) => c.chunkId));
  const chunks = chunkIds.length ? await Chunk.find({ _id: { $in: chunkIds }, course: courseId }, { source: 1, text: 1 }).lean() : [];
  const sources = chunks.length
    ? await SourceDocument.find({ _id: { $in: chunks.map((c) => c.source) } }, { title: 1, url: 1 }).lean()
    : [];
  const chunkById = new Map(chunks.map((c) => [String(c._id), c]));
  const sourceById = new Map(sources.map((s) => [String(s._id), s]));
  return new Map(
    lectures.map((r) => [
      r.id as string,
      citations(r).map(({ n, chunkId }) => {
        // A citation whose text is not available (an uploaded source of a copied course) keeps only its number.
        const chunk = chunkById.get(chunkId);
        const source = chunk && sourceById.get(String(chunk.source));
        if (!chunk || !source) return { n };
        const excerpt = chunk.text.length > EXCERPT_CHARS ? `${chunk.text.slice(0, EXCERPT_CHARS)}…` : chunk.text;
        return { n, title: source.title, url: source.url ?? undefined, excerpt };
      }),
    ]),
  );
}

/** Deletes a course with everything hanging off it, atomically. LlmCall records stay as cost history. */
export async function deleteCourse(courseId: Types.ObjectId): Promise<void> {
  await mongoose.connection.transaction(async (session) => {
    const course = await Course.findById(courseId).session(session);
    if (!course) return;
    const owned: mongoose.Model<any>[] = [Module, Resource, Attempt, Mastery, SourceDocument, Chunk, Explanation, GenerationJob];
    // Sequential on purpose: operations of one transaction must not run concurrently.
    for (const model of owned) await model.deleteMany({ course: courseId }, { session });
    await LearnerProfile.deleteOne({ _id: course.profile }, { session });
    await course.deleteOne({ session });
  });
}

/**
 * UC-2: saves the questionnaire as a LearnerProfile and a draft Course, then starts sub-topic extraction.
 * At most `maxCoursesPerUserPerDay` new courses per rolling 24 hours (copies of other courses do not count).
 */
export async function createCourse(userId: Types.ObjectId, q: Questionnaire): Promise<CourseDoc> {
  const { maxCoursesPerUserPerDay: limit } = await getSettings();
  const since = new Date(Date.now() - 24 * 3600_000);
  // ponytail: concurrent requests can overshoot the limit by one or two; a per-user counter document would close it.
  if ((await Course.countDocuments({ owner: userId, sourceCourse: { $exists: false }, createdAt: { $gte: since } })) >= limit) {
    throw new AppError(429, 'COURSE_LIMIT_REACHED', 'Daily limit of new courses reached', { limit });
  }
  const course = await mongoose.connection.transaction(async (session) => {
    const [profile] = await LearnerProfile.create(
      [{ user: userId, topic: q.topic, goal: q.goal, level: q.level, hoursPerWeek: q.hoursPerWeek, weeks: q.weeks, language: q.language }],
      { session },
    );
    const [created] = await Course.create(
      [{ owner: userId, profile: profile._id, title: q.topic, language: q.language, targetMastery: q.targetMastery }],
      { session },
    );
    return created;
  });
  await enqueue('topics', { courseId: course._id, userId });
  return course;
}

/** Statuses in which the questionnaire can change (FR-4): until the syllabus is approved and content generation can start. */
const EDITABLE: CourseStatus[] = ['draft', 'sources', 'diagnostic', 'syllabus'];

/** FR-4. Fields that shaped the sub-topics and the diagnostic change only in `draft` while no topics job is running. */
export async function updateQuestionnaire(course: CourseDoc, patch: QuestionnairePatch): Promise<void> {
  if (!EDITABLE.includes(course.status)) throw new AppError(409, 'QUESTIONNAIRE_LOCKED', 'The syllabus is approved; the questionnaire can no longer change');
  const draftOnly = DRAFT_ONLY_FIELDS.filter((f) => patch[f] !== undefined);
  if (draftOnly.length) {
    const running = await GenerationJob.exists({ course: course._id, type: 'topics', status: { $in: ['queued', 'running'] } });
    if (course.status !== 'draft' || running) {
      throw new AppError(409, 'QUESTIONNAIRE_FIELD_LOCKED', `${draftOnly.join(', ')} can change only before the sub-topics are extracted`, { fields: draftOnly });
    }
  }
  const { targetMastery, ...profile } = patch;
  await mongoose.connection.transaction(async (session) => {
    await LearnerProfile.updateOne({ _id: course.profile }, { $set: profile }, { session });
    const courseSet = { targetMastery, language: patch.language, title: patch.topic };
    await Course.updateOne(
      { _id: course._id, status: { $in: EDITABLE } },
      { $set: Object.fromEntries(Object.entries(courseSet).filter(([, v]) => v !== undefined)) },
      { session },
    );
  });
}
