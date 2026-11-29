import type { CourseDto, StatsDto } from '@stezhka/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { config } from '../src/config';
import { Course } from '../src/models/course';
import { GenerationJob } from '../src/models/generation-job';
import { LlmCall } from '../src/models/llm-call';
import { Module } from '../src/models/module';
import { getSettings } from '../src/models/settings';
import { User } from '../src/models/user';
import { register } from '../src/modules/jobs/service';
import { fake } from '../src/modules/llm/service';
import { seedFixtureCourse } from '../src/seed';
import { type Profile, bearer } from './auth';

const profiles = {
  admin: { sub: 'auth0|admin', email: 'admin@example.com', email_verified: true },
  learner: { sub: 'auth0|learner', email: 'learner@example.com', email_verified: true },
};
const auth = {} as Record<keyof typeof profiles, string>;
const as = (who: keyof typeof profiles) => ({
  get: (url: string) => request(app).get(url).set('Authorization', auth[who]),
  put: (url: string, body: object) => request(app).put(url).set('Authorization', auth[who]).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', auth[who]).send(body),
  post: (url: string) => request(app).post(url).set('Authorization', auth[who]),
});
const me = (profile: Profile) => bearer(profile).then((a) => request(app).get('/api/users/me').set('Authorization', a));

beforeAll(async () => {
  for (const [name, profile] of Object.entries(profiles)) {
    auth[name as keyof typeof profiles] = await bearer(profile);
    await request(app).get('/api/users/me').set('Authorization', auth[name as keyof typeof profiles]);
  }
});

beforeEach(() => fake.reset());

describe('access', () => {
  const id = new Types.ObjectId();
  const routes: [string, string][] = [
    ['get', '/api/admin/stats'],
    ['get', '/api/admin/llm-calls'],
    ['get', '/api/admin/jobs'],
    ['get', '/api/admin/settings'],
    ['put', '/api/admin/settings'],
    ['get', '/api/admin/courses'],
    ['patch', `/api/admin/courses/${id}`],
  ];
  it.each(routes)('%s %s: guest 401, learner 403', async (method, url) => {
    const r = request(app) as unknown as Record<string, (u: string) => request.Test>;
    expect((await r[method](url)).status).toBe(401);
    expect((await r[method](url).set('Authorization', auth.learner).send({})).body.code).toBe('FORBIDDEN');
  });
});

describe('statistics (FR-36, FR-37)', () => {
  const day1 = new Date('2026-01-01T10:00:00Z');
  const day2 = new Date('2026-01-02T23:30:00Z');
  const courseA = new Types.ObjectId();
  const courseB = new Types.ObjectId(); // deleted: only its calls remain
  const call = (createdAt: Date, course: Types.ObjectId | undefined, step: string, model: string, attempt: number, outcome: string, durationMs: number, cost: number) => ({
    createdAt,
    updatedAt: createdAt,
    course,
    step,
    provider: 'fake',
    model,
    attempt,
    outcome,
    durationMs,
    cost,
    costSource: 'formula',
    inputTokens: 1000,
    outputTokens: 100 * attempt,
  });

  beforeAll(async () => {
    const owner = await User.findOne({ sub: profiles.learner.sub }).orFail();
    await Course.create({ _id: courseA, owner: owner._id, profile: new Types.ObjectId(), title: 'Python basics', language: 'en' });
    await Module.create([
      { course: courseA, order: 1, title: 'M1' },
      { course: courseA, order: 2, title: 'M2' },
      { course: courseA, order: 3, title: 'R', kind: 'remediation' },
    ]);
    await LlmCall.collection.insertMany([
      call(day1, courseA, 'lecture', 'sonnet', 1, 'schemaError', 100, 0.01),
      call(day1, courseA, 'lecture', 'sonnet', 2, 'ok', 200, 0.02),
      call(day1, courseA, 'tasks', 'sonnet', 1, 'ok', 300, 0.03),
      call(day1, courseA, 'grading', 'haiku', 1, 'ok', 50, 0.001),
      call(day2, courseB, 'topics', 'haiku', 1, 'validationError', 400, 0.001),
      call(day2, courseB, 'topics', 'haiku', 2, 'validationError', 500, 0.001),
      call(day2, courseB, 'topics', 'haiku', 3, 'validationError', 600, 0.001),
      call(day2, courseB, 'syllabus', 'sonnet', 1, 'providerError', 700, 0),
      call(day2, undefined, 'topics', 'haiku', 1, 'ok', 800, 0.002),
      call(new Date('2026-01-05T00:00:00Z'), courseA, 'lecture', 'sonnet', 1, 'ok', 9999, 1), // outside the period
    ]);
  });

  it('aggregates totals, days, steps, models, outcomes and course costs', async () => {
    const res = await as('admin').get('/api/admin/stats?from=2026-01-01T00:00:00Z&to=2026-01-03T00:00:00Z').expect(200);
    const s = res.body as StatsDto;
    expect(s.totals).toMatchObject({ calls: 9, requests: 6, ok: 4, inputTokens: 9000, outputTokens: 1300, avgMs: 406, p95Ms: 800 });
    expect(s.totals.validShare).toBeCloseTo(4 / 6);
    expect(s.totals.cost).toBeCloseTo(0.066);

    expect(s.daily.map((d) => [d.day, d.calls, d.p95Ms])).toEqual([['2026-01-01', 4, 300], ['2026-01-02', 5, 800]]);
    const step = Object.fromEntries(s.byStep.map((r) => [r.step, r]));
    expect(step.lecture).toMatchObject({ calls: 2, requests: 1, ok: 1, validShare: 1, avgMs: 150 });
    expect(step.topics).toMatchObject({ calls: 4, requests: 2, ok: 1, validShare: 0.5 });
    expect(s.byModel.map((r) => [r.model, r.calls])).toEqual([['sonnet', 4], ['haiku', 5]]);
    expect(Object.fromEntries(s.byOutcome.map((o) => [o.outcome, [o.calls, +o.share.toFixed(3)]]))).toEqual({
      ok: [4, 0.444],
      validationError: [3, 0.333],
      schemaError: [1, 0.111],
      providerError: [1, 0.111],
    });

    expect(s.courses).toMatchObject({ generated: 1, avgContentCostPerModule: 0.03 });
    expect(s.courses.avgCost).toBeCloseTo(0.061);
    expect(s.courses.top.map((c) => [c.courseId, c.title, c.ownerEmail, c.calls, c.modules])).toEqual([
      [String(courseA), 'Python basics', 'learner@example.com', 4, 2],
      [String(courseB), undefined, undefined, 4, 0],
    ]);
  });

  it('returns zeros for an empty period', async () => {
    const s = (await as('admin').get('/api/admin/stats?from=2020-01-01&to=2020-02-01').expect(200)).body as StatsDto;
    expect(s.totals).toMatchObject({ calls: 0, validShare: 0 });
    expect(s).toMatchObject({ daily: [], byStep: [], courses: { generated: 0, top: [] } });
    expect((await as('admin').get('/api/admin/stats?from=yesterday')).status).toBe(400);
  });

  it('lists raw calls with filters and pagination, without any prompt text', async () => {
    const res = await as('admin').get('/api/admin/llm-calls?outcome=validationError&limit=2').expect(200);
    expect(res.body).toMatchObject({ total: 3, page: 1, limit: 2 });
    expect(res.body.items.map((c: { attempt: number }) => c.attempt)).toEqual([3, 2]);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(
      ['attempt', 'cost', 'costSource', 'courseId', 'createdAt', 'durationMs', 'id', 'inputTokens', 'model', 'outcome', 'outputTokens', 'provider', 'step'].sort(),
    );
    const byCourse = await as('admin').get(`/api/admin/llm-calls?courseId=${courseA}&step=lecture&to=2026-01-03`).expect(200);
    expect(byCourse.body.total).toBe(2);
    expect((await as('admin').get('/api/admin/llm-calls?outcome=bad')).status).toBe(400);
  });
});

describe('settings (FR-38, UC-16)', () => {
  it('rejects invalid values with field paths and keeps the old settings', async () => {
    const { settings } = (await as('admin').get('/api/admin/settings').expect(200)).body;
    const res = await as('admin').put('/api/admin/settings', {
      ...settings,
      maxGradingsPerTask: -1,
      models: { ...settings.models, grading: '' },
      bktSlip: 2,
    });
    expect(res.status).toBe(400);
    expect(res.body.details.map((i: { path: string[] }) => i.path.join('.')).sort()).toEqual(['bktSlip', 'maxGradingsPerTask', 'models.grading']);
    expect((await as('admin').put('/api/admin/settings', { ...settings, typo: 1 })).status).toBe(400);
    expect(await getSettings()).toEqual(settings);
  });

  it('applies a change to the next request without restart and records who made it', async () => {
    const learner = await User.findOne({ sub: profiles.learner.sub }).orFail();
    const courseId = (await seedFixtureCourse(learner._id)).id as string;
    const course = (await as('learner').get(`/api/courses/${courseId}`).expect(200)).body as CourseDto;
    const open = course.modules[0].resources.find((r) => r.type === 'open')!;
    const submit = (text: string) => as('learner').post(`/api/courses/${courseId}/resources/${open.id}/attempts`).send({ text });

    const { settings } = (await as('admin').get('/api/admin/settings')).body;
    const res = await as('admin').put('/api/admin/settings', { ...settings, maxGradingsPerTask: 1, models: { ...settings.models, grading: 'claude-opus-5-5' } }).expect(200);
    expect(res.body.settings).toMatchObject({ maxGradingsPerTask: 1, models: { grading: 'claude-opus-5-5' } });
    expect(res.body.lastChange).toMatchObject({ email: 'admin@example.com', keys: ['models', 'maxGradingsPerTask'] });
    expect(Date.now() - Date.parse(res.body.lastChange.at)).toBeLessThan(5000);

    fake.script('grading', { criteria: [{ criterion: 1, points: 2 }, { criterion: 2, points: 1 }], comment: 'Good.', mistakes: [] });
    await submit('First answer').expect(201);
    expect((await LlmCall.findOne({ step: 'grading' }).sort({ createdAt: -1 }).orFail()).model).toBe('claude-opus-5-5');
    expect((await submit('Second answer').expect(429)).body).toMatchObject({ code: 'GRADING_LIMIT_REACHED', details: { limit: 1 } });

    const back = await as('admin').put('/api/admin/settings', settings).expect(200);
    expect(back.body.lastChange.keys).toEqual(['models', 'maxGradingsPerTask']);
  });
});

describe('jobs (FR-37)', () => {
  it('lists jobs with filters, steps, cost and limit; retries a failed job and resumes a stopped one', async () => {
    const learner = await User.findOne({ sub: profiles.learner.sub }).orFail();
    const course = await Course.create({ owner: learner._id, profile: new Types.ObjectId(), title: 'Jobs course', language: 'uk' });
    register('regenerate', async () => {});
    const base = { course: course._id, user: learner._id, type: 'regenerate' as const, costLimit: 4 };
    const failed = await GenerationJob.create({ ...base, status: 'failed', error: 'boom', steps: [{ name: 'a', status: 'failed', attempts: 2, error: 'boom' }] });
    const stopped = await GenerationJob.create({ ...base, status: 'stopped', cost: 4.1, error: 'The generation cost limit has been reached' });
    await GenerationJob.create({ ...base, type: 'demo' as const, status: 'done' });

    const list = await as('admin').get('/api/admin/jobs?type=regenerate').expect(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items[0]).toMatchObject({ id: stopped.id, status: 'stopped', cost: 4.1, costLimit: 4, userEmail: 'learner@example.com', courseTitle: 'Jobs course' });
    const onlyFailed = await as('admin').get('/api/admin/jobs?status=failed').expect(200);
    expect(onlyFailed.body.items).toMatchObject([{ id: failed.id, steps: [{ name: 'a', status: 'failed', attempts: 2, error: 'boom' }] }]);
    expect((await as('admin').get('/api/admin/jobs?status=nope')).status).toBe(400);

    await as('admin').post(`/api/jobs/${failed.id}/retry`).expect(200);
    expect((await as('admin').post(`/api/jobs/${stopped.id}/retry`).expect(200)).body).toMatchObject({ status: 'queued', costLimit: 8.1 });
    await vi.waitFor(async () => {
      const statuses = await GenerationJob.find({ _id: { $in: [failed._id, stopped._id] } }).distinct('status');
      expect(statuses).toEqual(['done']);
    });
  });
});

describe('catalogue moderation (FR-39, UC-17)', () => {
  it('lists published courses with owner e-mail and search; hides and unhides without touching anything else', async () => {
    const owner = await User.findOne({ sub: profiles.learner.sub }).orFail();
    const make = (title: string, visibility: 'public' | 'private') =>
      Course.create({ owner: owner._id, profile: new Types.ObjectId(), title, language: 'uk', visibility, status: 'ready' });
    const pub = await make('Рекурсія (a.k.a. recursion)', 'public');
    await make('Private one', 'private');

    const list = await as('admin').get('/api/admin/courses').expect(200);
    expect(list.body.items).toMatchObject([{ id: pub.id, ownerEmail: 'learner@example.com', hiddenByAdmin: false, visibility: 'public' }]);
    expect((await as('admin').get(`/api/admin/courses?q=${encodeURIComponent('(a.k.a.')}`)).body.total).toBe(1);
    expect((await as('admin').get('/api/admin/courses?q=LEARNER@')).body.total).toBe(1);
    expect((await as('admin').get('/api/admin/courses?q=.*x')).body.total).toBe(0);

    const before = await Course.findById(pub._id).lean().orFail();
    const hidden = await as('admin').patch(`/api/admin/courses/${pub.id}`, { hidden: true }).expect(200);
    expect(hidden.body).toMatchObject({ id: pub.id, hiddenByAdmin: true });
    const after = await Course.findById(pub._id).lean().orFail();
    expect({ ...after, hiddenByAdmin: false }).toEqual(before);
    expect((await as('admin').get('/api/admin/courses?hidden=true')).body.total).toBe(1);
    expect((await as('admin').get('/api/admin/courses?hidden=false')).body.total).toBe(0);

    await as('admin').patch(`/api/admin/courses/${pub.id}`, { hidden: false }).expect(200);
    expect((await Course.findById(pub._id).orFail()).hiddenByAdmin).toBe(false);
    expect((await as('admin').patch(`/api/admin/courses/${pub.id}`, { hidden: 'yes' })).status).toBe(400);
    expect((await as('admin').patch(`/api/admin/courses/${new Types.ObjectId()}`, { hidden: true })).status).toBe(404);
  });
});

describe('admin bootstrap from ADMIN_EMAILS', () => {
  it('grants and revokes the role of an existing user on the next request', async () => {
    const carol = { sub: 'auth0|carol', email: 'carol@example.com', email_verified: true };
    expect((await me(carol)).body.role).toBe('learner');
    config.adminEmails.add('carol@example.com');
    try {
      expect((await me(carol)).body.role).toBe('admin');
    } finally {
      config.adminEmails.delete('carol@example.com');
    }
    expect((await me(carol)).body.role).toBe('learner');
  });

  it('waits for the e-mail to be verified and picks the verification up from Auth0', async () => {
    config.adminEmails.add('dave@example.com');
    try {
      const dave = { sub: 'auth0|dave', email: 'dave@example.com', email_verified: false };
      expect((await me(dave)).body.role).toBe('learner');
      expect((await me(dave)).body.role).toBe('learner');
      expect((await me({ ...dave, email_verified: true })).body).toMatchObject({ role: 'admin', emailVerified: true });
    } finally {
      config.adminEmails.delete('dave@example.com');
    }
  });
});
