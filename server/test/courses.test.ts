import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { Attempt } from '../src/models/attempt';
import { Resource } from '../src/models/resource';
import { User } from '../src/models/user';
import { seedFixtureCourse } from '../src/seed';
import { bearer } from './auth';

const alice = { sub: 'auth0|alice', email: 'alice@example.com', email_verified: true };
const bob = { sub: 'auth0|bob', email: 'bob@example.com', email_verified: true };
let aliceAuth: string;
let bobAuth: string;
let courseId: string;

beforeAll(async () => {
  aliceAuth = await bearer(alice);
  bobAuth = await bearer(bob);
  await request(app).get('/api/users/me').set('Authorization', aliceAuth);
  const owner = await User.findOne({ sub: alice.sub }).orFail();
  courseId = (await seedFixtureCourse(owner._id)).id;
});

const get = (url: string, auth: string) => request(app).get(url).set('Authorization', auth);

describe('ownership', () => {
  it('lists only my courses', async () => {
    const mine = await get('/api/courses', aliceAuth);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ total: 1, page: 1, limit: 20 });
    expect(mine.body.items[0]).toMatchObject({ id: courseId, status: 'ready', moduleCount: 2, progress: 0 });
    expect(mine.body.items[0].route).toEqual([
      { title: 'Змінні та базові типи даних', status: 'open' },
      { title: 'Умови та цикли', status: 'locked' },
    ]);

    const theirs = await get('/api/courses', bobAuth);
    expect(theirs.body).toMatchObject({ total: 0, items: [] });
  });

  it("hides another learner's course behind 404", async () => {
    expect((await get(`/api/courses/${courseId}`, bobAuth)).status).toBe(404);
    expect((await get('/api/courses/not-an-id', aliceAuth)).body.code).toBe('COURSE_NOT_FOUND');
    expect((await request(app).get(`/api/courses/${courseId}`)).status).toBe(401);
  });

  it('validates pagination', async () => {
    expect((await get('/api/courses?limit=1000', aliceAuth)).status).toBe(400);
  });
});

describe('course DTO', () => {
  it('returns modules with resources and strips answers until a graded attempt', async () => {
    const res = await get(`/api/courses/${courseId}`, aliceAuth);
    expect(res.status).toBe(200);
    const { modules, topics } = res.body;
    expect(topics).toHaveLength(2);
    expect(modules.map((m: { order: number }) => m.order)).toEqual([1, 2]);
    const resources = modules.flatMap((m: { resources: unknown[] }) => m.resources);
    expect(new Set(resources.map((r: { type: string }) => r.type))).toEqual(new Set(['lecture', 'mcq', 'open', 'practice', 'code']));

    const mcq = resources.find((r: { type: string }) => r.type === 'mcq');
    expect(mcq.content.options).toHaveLength(4);
    expect(mcq.content).not.toHaveProperty('correct');
    expect(mcq.content).not.toHaveProperty('explanation');
    const code = resources.find((r: { type: string }) => r.type === 'code');
    expect(code.content).not.toHaveProperty('solution');
    expect(code.content.tests).toHaveLength(6);
    expect(JSON.stringify(res.body)).not.toContain('count += 1');

    const user = await User.findOne({ sub: alice.sub }).orFail();
    await Attempt.create({ user: user._id, course: courseId, resource: mcq.id, answer: { selected: [1] }, score: 1, status: 'graded' });
    const after = await get(`/api/courses/${courseId}`, aliceAuth);
    const revealed = after.body.modules.flatMap((m: { resources: unknown[] }) => m.resources).find((r: { id: string }) => r.id === mcq.id);
    expect(revealed.content).toMatchObject({ correct: [1] });
    expect(revealed.content.explanation).toBeTruthy();

    const list = await get('/api/courses', aliceAuth);
    expect(list.body.items[0].progress).toBeCloseTo(1 / (await Resource.countDocuments({ course: courseId })));
  });
});
