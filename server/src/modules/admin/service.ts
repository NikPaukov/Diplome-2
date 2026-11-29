import type {
  AdminCourseDto,
  AdminCoursesQuery,
  AdminJobDto,
  CallMetrics,
  CallsQuery,
  CourseCostDto,
  JobsQuery,
  LlmCallDto,
  LlmOutcome,
  Page,
  StatsDto,
} from '@stezhka/shared';
import type { Types } from 'mongoose';
import type { z } from 'zod';
import { AppError } from '../../lib/http';
import { Course } from '../../models/course';
import { GenerationJob } from '../../models/generation-job';
import { LlmCall } from '../../models/llm-call';
import { Module } from '../../models/module';
import { User } from '../../models/user';
import { type JobType, toJobDto } from '../jobs/service';

type Id = Types.ObjectId;
const DAY = 86_400_000;
const CONTENT_STEPS = ['lecture', 'tasks'];
const TOP_COURSES = 10;

const metrics = {
  calls: { $sum: 1 },
  requests: { $sum: { $cond: [{ $eq: ['$attempt', 1] }, 1, 0] } },
  ok: { $sum: { $cond: [{ $eq: ['$outcome', 'ok'] }, 1, 0] } },
  inputTokens: { $sum: '$inputTokens' },
  outputTokens: { $sum: '$outputTokens' },
  cost: { $sum: '$cost' },
  avgMs: { $avg: '$durationMs' },
  p95Ms: { $percentile: { input: '$durationMs', p: [0.95], method: 'approximate' } },
};
type MetricsRow = Omit<CallMetrics, 'validShare' | 'p95Ms'> & { _id: unknown; p95Ms: number[] };

const toMetrics = ({ _id, p95Ms, ...m }: MetricsRow): CallMetrics => ({
  ...m,
  validShare: m.requests ? m.ok / m.requests : 0,
  avgMs: Math.round(m.avgMs),
  p95Ms: Math.round(p95Ms[0]),
});
const EMPTY: CallMetrics = { calls: 0, requests: 0, ok: 0, validShare: 0, inputTokens: 0, outputTokens: 0, cost: 0, avgMs: 0, p95Ms: 0 };

/** Number of main modules of the course in `_id`, as `modules`. */
const moduleCount = [
  {
    $lookup: {
      from: Module.collection.name,
      localField: '_id',
      foreignField: 'course',
      pipeline: [{ $match: { kind: 'main' } }, { $count: 'n' }],
      as: 'moduleCount',
    },
  },
  { $set: { modules: { $ifNull: [{ $first: '$moduleCount.n' }, 0] } } },
];

/** Generation and cost statistics over LlmCall for [from, to) (FR-36, FR-37, UC-15); index { createdAt }. */
export async function stats(query: { from?: Date; to?: Date }): Promise<StatsDto> {
  const to = query.to ?? new Date();
  const from = query.from ?? new Date(to.getTime() - 30 * DAY);
  const inPeriod = { createdAt: { $gte: from, $lt: to } };

  const [[calls], [courses]] = await Promise.all([
    LlmCall.aggregate<Record<'totals' | 'daily' | 'byStep' | 'byModel', MetricsRow[]> & { byOutcome: { _id: LlmOutcome; calls: number }[] }>([
      { $match: inPeriod },
      {
        $facet: {
          totals: [{ $group: { _id: null, ...metrics } }],
          daily: [{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, ...metrics } }, { $sort: { _id: 1 } }],
          byStep: [{ $group: { _id: '$step', ...metrics } }, { $sort: { cost: -1, _id: 1 } }],
          byModel: [{ $group: { _id: '$model', ...metrics } }, { $sort: { cost: -1, _id: 1 } }],
          byOutcome: [{ $group: { _id: '$outcome', calls: { $sum: 1 } } }, { $sort: { calls: -1, _id: 1 } }],
        },
      },
    ]),
    LlmCall.aggregate<{
      summary: { generated: number; cost: number; contentCost: number; modules: number }[];
      top: (Omit<CourseCostDto, 'courseId'> & { _id: Id })[];
    }>([
      { $match: { ...inPeriod, course: { $ne: null } } },
      {
        $group: {
          _id: '$course',
          calls: { $sum: 1 },
          cost: { $sum: '$cost' },
          contentCost: { $sum: { $cond: [{ $in: ['$step', CONTENT_STEPS] }, '$cost', 0] } },
          generated: { $max: { $in: ['$step', CONTENT_STEPS] } },
        },
      },
      {
        $facet: {
          summary: [
            { $match: { generated: true } },
            ...moduleCount,
            {
              $group: {
                _id: null,
                generated: { $sum: 1 },
                cost: { $sum: '$cost' },
                contentCost: { $sum: { $cond: [{ $gt: ['$modules', 0] }, '$contentCost', 0] } },
                modules: { $sum: '$modules' },
              },
            },
          ],
          top: [
            { $sort: { cost: -1, _id: 1 } },
            { $limit: TOP_COURSES },
            ...moduleCount,
            { $lookup: { from: Course.collection.name, localField: '_id', foreignField: '_id', as: 'course' } },
            { $lookup: { from: User.collection.name, localField: 'course.owner', foreignField: '_id', as: 'owner' } },
            {
              $project: {
                calls: 1,
                cost: 1,
                contentCost: 1,
                modules: 1,
                title: { $first: '$course.title' },
                ownerEmail: { $first: '$owner.email' },
              },
            },
          ],
        },
      },
    ]),
  ]);

  const total = calls.totals[0] ? toMetrics(calls.totals[0]) : EMPTY;
  const summary = courses.summary[0];
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    totals: total,
    daily: calls.daily.map((r) => ({ day: r._id as string, ...toMetrics(r) })),
    byStep: calls.byStep.map((r) => ({ step: r._id as StatsDto['byStep'][number]['step'], ...toMetrics(r) })),
    byModel: calls.byModel.map((r) => ({ model: r._id as string, ...toMetrics(r) })),
    byOutcome: calls.byOutcome.map((r) => ({ outcome: r._id, calls: r.calls, share: r.calls / total.calls })),
    courses: {
      generated: summary?.generated ?? 0,
      avgCost: summary ? summary.cost / summary.generated : 0,
      avgContentCostPerModule: summary?.modules ? summary.contentCost / summary.modules : 0,
      top: courses.top.map(({ _id, ...c }) => ({ courseId: String(_id), ...c })),
    },
  };
}

const range = (from?: Date, to?: Date) =>
  from || to ? { createdAt: { ...(from && { $gte: from }), ...(to && { $lt: to }) } } : {};

/** The raw call log, newest first (FR-36). */
export async function listCalls(q: CallsQuery): Promise<Page<LlmCallDto>> {
  const filter = {
    ...(q.step && { step: q.step }),
    ...(q.model && { model: q.model }),
    ...(q.outcome && { outcome: q.outcome }),
    ...(q.courseId && { course: q.courseId }),
    ...(q.jobId && { job: q.jobId }),
    ...range(q.from, q.to),
  };
  const [rows, total] = await Promise.all([
    LlmCall.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .populate<{ user?: { email: string } | null }>('user', 'email')
      .lean(),
    LlmCall.countDocuments(filter),
  ]);
  const items = rows.map((c) => ({
    id: String(c._id),
    createdAt: c.createdAt.toISOString(),
    step: c.step,
    provider: c.provider,
    model: c.model,
    attempt: c.attempt,
    outcome: c.outcome,
    inputTokens: c.inputTokens,
    outputTokens: c.outputTokens,
    durationMs: c.durationMs,
    cost: c.cost,
    costSource: c.costSource,
    error: c.error ?? undefined,
    courseId: c.course ? String(c.course) : undefined,
    jobId: c.job ? String(c.job) : undefined,
    userEmail: c.user?.email,
  }));
  return { items, total, page: q.page, limit: q.limit };
}

/** All jobs, newest first, with their steps, cost and limit (FR-37). */
export async function listJobs(q: z.infer<typeof JobsQuery>): Promise<Page<AdminJobDto>> {
  const filter = { ...(q.status && { status: q.status }), ...(q.type && { type: q.type as JobType }) };
  const [jobs, total] = await Promise.all([
    GenerationJob.find(filter).sort({ createdAt: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    GenerationJob.countDocuments(filter),
  ]);
  const [users, courses] = await Promise.all([
    User.find({ _id: { $in: jobs.map((j) => j.user) } }, { email: 1 }).lean(),
    Course.find({ _id: { $in: jobs.map((j) => j.course) } }, { title: 1 }).lean(),
  ]);
  const email = new Map(users.map((u) => [String(u._id), u.email]));
  const title = new Map(courses.map((c) => [String(c._id), c.title]));
  const items = jobs.map((j) => ({ ...toJobDto(j), userEmail: email.get(String(j.user)), courseTitle: title.get(String(j.course)) }));
  return { items, total, page: q.page, limit: q.limit };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function toAdminCourse(c: {
  _id: Id;
  title: string;
  language: AdminCourseDto['language'];
  visibility: AdminCourseDto['visibility'];
  hiddenByAdmin: boolean;
  createdAt: Date;
  owner: { email?: string } | Id | null;
}): AdminCourseDto {
  return {
    id: String(c._id),
    title: c.title,
    language: c.language,
    visibility: c.visibility,
    hiddenByAdmin: c.hiddenByAdmin,
    ownerEmail: c.owner && 'email' in c.owner ? c.owner.email : undefined,
    createdAt: c.createdAt.toISOString(),
  };
}

/** Published courses for moderation (FR-39, UC-17), searched by title or owner e-mail. */
export async function listPublishedCourses(q: z.infer<typeof AdminCoursesQuery>): Promise<Page<AdminCourseDto>> {
  const rx = q.q ? new RegExp(escapeRegex(q.q), 'i') : undefined;
  const owners = rx ? await User.find({ email: rx }, { _id: 1 }).lean() : [];
  const filter = {
    visibility: 'public' as const,
    ...(q.hidden && { hiddenByAdmin: q.hidden === 'true' }),
    ...(rx && { $or: [{ title: rx }, { owner: { $in: owners.map((o) => o._id) } }] }),
  };
  const [rows, total] = await Promise.all([
    Course.find(filter, { title: 1, language: 1, visibility: 1, hiddenByAdmin: 1, createdAt: 1, owner: 1 })
      .sort({ createdAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .populate<{ owner: { email: string } | null }>('owner', 'email')
      .lean(),
    Course.countDocuments(filter),
  ]);
  return { items: rows.map(toAdminCourse), total, page: q.page, limit: q.limit };
}

/** Hides a course from the catalogue or returns it; nothing else changes (not even its activity time). */
export async function setHidden(courseId: string, hidden: boolean): Promise<AdminCourseDto> {
  const course = /^[0-9a-f]{24}$/i.test(courseId)
    ? await Course.findByIdAndUpdate(courseId, { hiddenByAdmin: hidden }, { returnDocument: 'after', timestamps: false })
        .populate<{ owner: { email: string } | null }>('owner', 'email')
        .lean()
    : null;
  if (!course) throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
  return toAdminCourse(course);
}
