import {
  type CatalogItemDto,
  type CatalogQuery,
  CoursePreviewDto,
  type JoinBody,
  type JoinResultDto,
  type LectureContent,
  type Page,
  type SharingDto,
  type Visibility,
} from '@stezhka/shared';
import { randomBytes } from 'node:crypto';
import mongoose, { type ClientSession, Types } from 'mongoose';
import { AppError } from '../../lib/http';
import { Chunk } from '../../models/chunk';
import { Course, type CourseDoc } from '../../models/course';
import { LearnerProfile } from '../../models/learner-profile';
import { Module } from '../../models/module';
import { Resource } from '../../models/resource';
import { SourceDocument } from '../../models/source-document';
import { setInitialMastery } from '../mastery/service';

// Sharing and catalogue (FR-32 – FR-35, UC-13, UC-14). Others see and copy only the base course: main modules and
// the current version of their resources, web sources with their chunks. See CODE-PLAN section 2.

/** Courses shown in the catalogue and reachable by id. An admin-hidden course leaves the catalogue only (FR-39). */
const LISTED = { visibility: 'public', hiddenByAdmin: false, status: 'ready' } as const;

/** Copies one learner may create per rolling 24 hours: a join costs no model call, so this is the only brake. */
export const MAX_JOINS_PER_DAY = 10;

// 16 random bytes = 128 bits, base64url → 22 characters.
const newToken = () => randomBytes(16).toString('base64url');
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const OBJECT_ID = /^[0-9a-f]{24}$/i;

const notFound = () => new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');

export function sharingDto(course: CourseDoc): SharingDto {
  return {
    visibility: course.visibility,
    shareToken: course.shareToken ?? undefined,
    hiddenByAdmin: course.hiddenByAdmin,
    canShare: !course.sourceCourse && course.status === 'ready',
  };
}

/**
 * UC-13. `link` and `public` need a ready original. A copy is never shared: it would let anyone re-publish someone
 * else's course under their name, again and again, and keep it circulating after its author unpublished it.
 * The token lives while the course is not private (switching link ↔ public keeps links working); private drops it.
 */
export async function setVisibility(course: CourseDoc, visibility: Visibility): Promise<SharingDto> {
  if (visibility !== 'private') {
    if (course.sourceCourse) throw new AppError(409, 'COPY_NOT_SHAREABLE', 'A copy of another course cannot be shared');
    if (course.status !== 'ready') throw new AppError(409, 'COURSE_NOT_READY', 'Only a ready course can be shared');
  }
  if (visibility === 'public' && course.visibility !== 'public') course.publishedAt = new Date();
  course.visibility = visibility;
  course.shareToken = visibility === 'private' ? undefined : (course.shareToken ?? newToken());
  await course.save({ timestamps: false }); // not learning activity (inactivity reminders read updatedAt)
  return sharingDto(course);
}

/** A new link; the old one stops working at once. */
export async function regenerateToken(course: CourseDoc): Promise<SharingDto> {
  if (course.visibility === 'private') throw new AppError(409, 'COURSE_PRIVATE', 'The course is not shared');
  course.shareToken = newToken();
  await course.save({ timestamps: false });
  return sharingDto(course);
}

/** A course in the catalogue. */
export async function listedCourse(courseId: string): Promise<CourseDoc> {
  const course = OBJECT_ID.test(courseId) ? await Course.findOne({ _id: courseId, ...LISTED }) : null;
  if (!course) throw notFound();
  return course;
}

/**
 * A course behind a share link. An admin-hidden course stays reachable here: FR-39 takes a course out of the
 * catalogue, the platform's own listing, while a link is the owner's private act of sharing.
 */
export async function linkedCourse(token: string): Promise<CourseDoc> {
  const course = TOKEN.test(token)
    ? await Course.findOne({ shareToken: token, visibility: { $in: ['link', 'public'] }, status: 'ready' })
    : null;
  if (!course) throw notFound();
  return course;
}

/** FR-34 / UC-14 step 2: built field by field and parsed through the allow-list schema. No lecture or task text. */
export async function previewDto(course: CourseDoc): Promise<CoursePreviewDto> {
  const [profile, modules] = await Promise.all([
    LearnerProfile.findById(course.profile, { level: 1 }).orFail().lean(),
    Module.find({ course: course._id, kind: 'main' }, { title: 1, objectives: 1 }).sort({ order: 1 }).lean(),
  ]);
  return CoursePreviewDto.parse({
    title: course.title,
    language: course.language,
    level: profile.level,
    topics: course.topics.map((t) => t.title),
    moduleCount: modules.length,
    modules: modules.map((m) => ({ title: m.title, objectives: m.objectives.map((o) => o.text) })),
  });
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * FR-34. Search is a case-insensitive substring match of the escaped query in the title and sub-topic titles: user
 * input is a literal, so no injection and no catastrophic backtracking. `$text` was rejected: MongoDB has no Ukrainian
 * stemmer and matches whole words only, so "цикл" would miss "цикли" and "pyth" would miss "Python".
 * ponytail: scans every public course (partial index on publishedAt); move to Atlas Search when that grows past ~10⁴.
 */
export async function listCatalog({ q, language, level, page, limit }: CatalogQuery): Promise<Page<CatalogItemDto>> {
  const match: Record<string, unknown> = { ...LISTED };
  if (language) match.language = language;
  if (q) {
    const pattern = new RegExp(escapeRegex(q), 'i');
    match.$or = [{ title: pattern }, { 'topics.title': pattern }];
  }
  const [result] = await Course.aggregate<{ total: { n: number }[]; items: CatalogItemDto[] }>([
    { $match: match },
    { $sort: { publishedAt: -1, _id: -1 } },
    {
      $lookup: {
        from: LearnerProfile.collection.name,
        localField: 'profile',
        foreignField: '_id',
        as: 'profile',
        pipeline: [{ $project: { level: 1 } }],
      },
    },
    { $set: { level: { $first: '$profile.level' } } },
    ...(level ? [{ $match: { level } }] : []),
    {
      $facet: {
        total: [{ $count: 'n' }],
        items: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $lookup: {
              from: Module.collection.name,
              localField: '_id',
              foreignField: 'course',
              as: 'modules',
              pipeline: [{ $match: { kind: 'main' } }, { $project: { _id: 1 } }],
            },
          },
          {
            $project: {
              _id: 0,
              id: { $toString: '$_id' },
              title: 1,
              language: 1,
              level: 1,
              topics: '$topics.title',
              moduleCount: { $size: '$modules' },
            },
          },
        ],
      },
    },
  ]);
  return { items: result.items, total: result.total[0]?.n ?? 0, page, limit };
}

/**
 * FR-35 / UC-14. A learner gets one private copy of a course: joining again returns that copy (also under a race,
 * through the unique owner + sourceCourse index). The owner cannot join their own course.
 */
export async function joinCourse(original: CourseDoc, userId: Types.ObjectId, body: JoinBody): Promise<JoinResultDto> {
  if (original.owner.equals(userId)) throw new AppError(409, 'OWN_COURSE', 'This is your own course');
  const existing = () => Course.findOne({ owner: userId, sourceCourse: original._id }, { _id: 1 });
  const found = await existing();
  if (found) return { courseId: found.id, existing: true };

  const since = new Date(Date.now() - 24 * 3600_000);
  // ponytail: concurrent joins can overshoot by a few; a per-user counter document would close it.
  if ((await Course.countDocuments({ owner: userId, sourceCourse: { $exists: true }, createdAt: { $gte: since } })) >= MAX_JOINS_PER_DAY) {
    throw new AppError(429, 'JOIN_LIMIT_REACHED', 'Daily limit of joined courses reached', { limit: MAX_JOINS_PER_DAY });
  }
  try {
    const courseId = await mongoose.connection.transaction((session) => copyCourse(original, userId, body, session));
    return { courseId: String(courseId), existing: false };
  } catch (err) {
    const raced = (err as { code?: number }).code === 11000 && (await existing());
    if (raced) return { courseId: raced.id, existing: true };
    throw err;
  }
}

/**
 * The copy rule, collection by collection (one transaction; reads go through the session too):
 * LearnerProfile — new: joiner, original topic and language, joiner's level; the author's goal is not copied, the topic
 *   stands in for it; hours and weeks are the original's (they sized the course).
 * Course — new owner, `sourceCourse`, private, no token, status ready, joiner's target; no diagnostic, no syllabus.
 * SourceDocument + Chunk — web sources that were indexed, with their chunks and embeddings. Uploaded ones are not copied.
 * Module — main only, renumbered 1..n, the first open, the rest locked.
 * Resource — the current version of each resource of those modules, `version` 1; lecture citations re-pointed to the
 *   copied chunks. A citation of an uploaded chunk keeps its id: the course page resolves chunks only within the
 *   course, so it shows as `[n]` without title or text.
 * Mastery — initial P(L) per topic from the joiner's level (no diagnostic answers).
 * Not copied: attempts, mastery, explanations, remediation modules, jobs, the questionnaire goal.
 */
export async function copyCourse(original: CourseDoc, userId: Types.ObjectId, { level, targetMastery }: JoinBody, session: ClientSession) {
  // Sequential on purpose: operations of one transaction must not run concurrently.
  const profile = await LearnerProfile.findById(original.profile).session(session).orFail();
  const modules = await Module.find({ course: original._id, kind: 'main' }).sort({ order: 1 }).session(session);
  const resources = await Resource.find({ module: { $in: modules.map((m) => m._id) } }).session(session);
  const sources = await SourceDocument.find({ course: original._id, origin: 'web', status: 'indexed' }).session(session);
  const chunks = await Chunk.find({ source: { $in: sources.map((s) => s._id) } }).session(session).lean();

  const [newProfile] = await LearnerProfile.create(
    [{ user: userId, topic: profile.topic, goal: profile.topic, level, hoursPerWeek: profile.hoursPerWeek, weeks: profile.weeks, language: profile.language }],
    { session },
  );
  const [course] = await Course.create(
    [
      {
        owner: userId,
        profile: newProfile._id,
        title: original.title,
        language: original.language,
        topics: original.topics.map(({ id, title }) => ({ id, title })),
        status: 'ready',
        targetMastery,
        grounded: original.grounded,
        sourceCourse: original._id,
      },
    ],
    { session },
  );

  const newId = new Map<string, Types.ObjectId>();
  const remap = (id: unknown) => {
    const key = String(id);
    if (!newId.has(key)) newId.set(key, new Types.ObjectId());
    return newId.get(key)!;
  };
  await SourceDocument.insertMany(
    sources.map((s) => ({
      _id: remap(s._id),
      course: course._id,
      origin: 'web',
      title: s.title,
      url: s.url,
      summary: s.summary,
      status: s.status,
      chunkCount: s.chunkCount,
    })),
    { session },
  );
  await Chunk.insertMany(
    chunks.map((c) => ({ _id: remap(c._id), course: course._id, source: remap(c.source), order: c.order, text: c.text, embedding: c.embedding })),
    { session },
  );
  const copiedChunks = new Set(chunks.map((c) => String(c._id)));
  await Module.insertMany(
    modules.map((m, i) => ({
      _id: remap(m._id),
      course: course._id,
      order: i + 1,
      title: m.title,
      objectives: m.objectives.map(({ id, text, topic }) => ({ id, text, topic })),
      kind: 'main',
      status: i === 0 ? 'open' : 'locked',
    })),
    { session },
  );
  await Resource.insertMany(
    resources.map((r) => {
      let content = r.content;
      if (r.type === 'lecture') {
        const lecture = content as LectureContent;
        const citations = lecture.citations.map(({ n, chunkId }) => ({ n, chunkId: copiedChunks.has(chunkId) ? String(remap(chunkId)) : chunkId }));
        content = { ...lecture, citations };
      }
      return { course: course._id, module: remap(r.module), order: r.order, type: r.type, objectives: r.objectives, content, version: 1 };
    }),
    { session },
  );
  await setInitialMastery({ userId, courseId: course._id, topics: original.topics.map((t) => t.id), level, answers: [] }, session);
  return course._id;
}
