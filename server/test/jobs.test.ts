import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { JobDto } from '@stezhka/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { app } from '../src/app';
import { GenerationJob } from '../src/models/generation-job';
import { LlmCall } from '../src/models/llm-call';
import { updateSettings } from '../src/models/settings';
import { User, type UserDoc } from '../src/models/user';
import { registerDemoJob } from '../src/modules/jobs/demo';
import { enqueue, jobEvents, register, resumeJobs } from '../src/modules/jobs/service';
import { fake, generate } from '../src/modules/llm/service';
import { bearer } from './auth';

const profiles = {
  alice: { sub: 'auth0|alice', email: 'alice@example.com', email_verified: true },
  bob: { sub: 'auth0|bob', email: 'bob@example.com', email_verified: true },
  admin: { sub: 'auth0|admin', email: 'admin@example.com', email_verified: true },
};
const auth = {} as Record<keyof typeof profiles, string>;
let alice: UserDoc;
const courseId = new Types.ObjectId();
const Titles = z.object({ titles: z.array(z.string()) });

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
};
const job = (id: unknown) => GenerationJob.findById(id).orFail();
const waitStatus = (id: unknown, status: string) =>
  vi.waitFor(async () => expect((await job(id)).status).toBe(status), { timeout: 5000, interval: 10 });
const start = (type: Parameters<typeof enqueue>[0], payload?: unknown) => enqueue(type, { courseId, userId: alice._id, payload });

beforeAll(async () => {
  for (const [name, profile] of Object.entries(profiles)) {
    auth[name as keyof typeof profiles] = await bearer(profile);
    await request(app).get('/api/users/me').set('Authorization', auth[name as keyof typeof profiles]);
  }
  alice = await User.findOne({ sub: profiles.alice.sub }).orFail();
  registerDemoJob();
});

beforeEach(async () => {
  fake.reset();
  await updateSettings({ maxConcurrentJobs: 2, costLimitUsd: 4, maxAttempts: 3 });
});

describe('job runner', () => {
  it('runs the demo job: durable steps, a gateway call, progress and cost', async () => {
    fake.script('topics', { titles: ['Base case', 'Recursive case'] });
    const { id } = await start('demo', { topic: 'Recursion' });
    await waitStatus(id, 'done');
    const done = await job(id);
    expect(done.steps.map((s) => [s.name, s.status, s.attempts, s.result])).toEqual([
      ['subtopics', 'done', 1, { titles: ['Base case', 'Recursive case'] }],
      ['count', 'done', 1, 2],
    ]);
    expect(done.progress).toMatchObject({ done: 2, total: 2 });
    expect(done.cost).toBeCloseTo((1000 * 0.1 + 500 * 0.5) / 1e6);
    expect(await LlmCall.countDocuments({ job: id, outcome: 'ok' })).toBe(1);
    expect(fake.requests[0].prompt).toContain('Recursion');
  });

  it('stops at the cost limit and keeps the steps already done', async () => {
    await updateSettings({ costLimitUsd: 0.0001 });
    fake.script('topics', { titles: ['a', 'b'] });
    register('syllabus', async (_job, ctx) => {
      for (const name of ['first', 'second']) {
        await ctx.step(name, () => generate({ step: 'topics', schema: Titles, system: 's', data: {}, ctx: ctx.llm }));
      }
    });
    const { id } = await start('syllabus');
    await waitStatus(id, 'stopped');
    const stopped = await job(id);
    expect(stopped.steps.map((s) => [s.name, s.status])).toEqual([['first', 'done'], ['second', 'failed']]);
    expect(stopped.steps[0].result).toEqual({ titles: ['a', 'b'] });
    expect(stopped.error).toMatch(/cost limit/);
    expect(fake.requests).toHaveLength(1);
  });

  it('skips finished steps when a failed job is retried', async () => {
    const runs = { first: 0, second: 0 };
    const seen: unknown[] = [];
    register('content', async (_job, ctx) => {
      const ids = await ctx.step('first', async () => {
        runs.first++;
        return ['m1', 'm2'];
      });
      seen.push(ids);
      await ctx.step('second', async () => {
        if (++runs.second === 1) throw new Error('simulated crash');
      });
    });
    const { id } = await start('content');
    await waitStatus(id, 'failed');
    expect((await job(id)).error).toBe('simulated crash');

    const res = await request(app).post(`/api/jobs/${id}/retry`).set('Authorization', auth.alice);
    expect(res.status).toBe(200);
    await waitStatus(id, 'done');
    expect(runs).toEqual({ first: 1, second: 2 });
    expect(seen).toEqual([['m1', 'm2'], ['m1', 'm2']]);
    expect((await job(id)).steps.map((s) => [s.name, s.attempts, s.error])).toEqual([['first', 1, undefined], ['second', 2, undefined]]);
  });

  it('resumes queued and running jobs on boot from the first unfinished step', async () => {
    const calls: string[] = [];
    register('diagnostic', async (_job, ctx) => {
      const a = await ctx.step('a', async () => calls.push('a'));
      await ctx.step('b', async () => calls.push(`b after ${JSON.stringify(a)}`));
    });
    const crashed = await GenerationJob.create({
      course: courseId,
      user: alice._id,
      type: 'diagnostic',
      status: 'running',
      costLimit: 4,
      steps: [{ name: 'a', status: 'done', attempts: 1, result: { x: 1 } }, { name: 'b', status: 'running', attempts: 1 }],
    });
    const queued = await GenerationJob.create({ course: courseId, user: alice._id, type: 'diagnostic', costLimit: 4 });

    expect(await resumeJobs()).toBe(2);
    await waitStatus(crashed.id, 'done');
    await waitStatus(queued.id, 'done');
    expect(calls).toContain('b after {"x":1}');
    expect(calls.filter((c) => c === 'a')).toHaveLength(1); // only the queued job ran step a
    expect((await job(crashed.id)).steps.map((s) => s.attempts)).toEqual([1, 2]);
  });

  it('runs at most maxConcurrentJobs at once', async () => {
    const gates = [gate(), gate(), gate(), gate()];
    let active = 0;
    let peak = 0;
    register('remediation', async (j) => {
      active++;
      peak = Math.max(peak, active);
      await gates[(j.payload as { i: number }).i].opened;
      active--;
    });
    const ids = await Promise.all([0, 1, 2, 3].map(async (i) => (await start('remediation', { i })).id));
    await vi.waitFor(() => expect(active).toBe(2));
    const statuses = async () => (await GenerationJob.find({ _id: { $in: ids } })).map((j) => j.status).sort();
    expect(await statuses()).toEqual(['queued', 'queued', 'running', 'running']);
    gates.forEach((g) => g.open());
    for (const id of ids) await waitStatus(id, 'done');
    expect(peak).toBe(2);
  });
});

describe('HTTP access', () => {
  it('shows a job to its owner and admins only', async () => {
    fake.script('topics', { titles: ['a', 'b'] });
    const { id } = await start('demo');
    await waitStatus(id, 'done');
    const get = (who: keyof typeof auth, jobId = id) => request(app).get(`/api/jobs/${jobId}`).set('Authorization', auth[who]);

    const mine = await get('alice');
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ id, courseId: String(courseId), type: 'demo', status: 'done', steps: [{ name: 'subtopics' }, { name: 'count' }] });
    expect(mine.body.steps[0]).not.toHaveProperty('result');
    expect((await get('admin')).status).toBe(200);
    expect((await get('bob')).body.code).toBe('JOB_NOT_FOUND');
    expect((await get('alice', 'nope')).status).toBe(404);
    expect((await request(app).get(`/api/jobs/${id}`)).status).toBe(401);
    expect((await request(app).post(`/api/jobs/${id}/retry`).set('Authorization', auth.bob)).status).toBe(404);
    expect((await request(app).post(`/api/jobs/${id}/retry`).set('Authorization', auth.alice)).body.code).toBe('JOB_NOT_RETRYABLE');
    expect((await request(app).get(`/api/jobs/${id}/events`).set('Authorization', auth.bob)).status).toBe(404);
  });

  it('lets only an admin continue a job stopped by its cost limit, with a raised limit', async () => {
    const stopped = await GenerationJob.create({ course: courseId, user: alice._id, type: 'regenerate', status: 'stopped', cost: 4.2, costLimit: 4 });
    register('regenerate', async () => {});
    const retry = (who: keyof typeof auth) => request(app).post(`/api/jobs/${stopped.id}/retry`).set('Authorization', auth[who]);
    expect((await retry('alice')).body.code).toBe('COST_LIMIT_RETRY_FORBIDDEN');
    const res = await retry('admin');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'queued', costLimit: 8.2 });
    await waitStatus(stopped.id, 'done');
  });
});

describe('GET /api/jobs/:id/events', () => {
  const events = (body: string): JobDto[] =>
    body
      .split('\n\n')
      .filter((chunk) => chunk.startsWith('data: '))
      .map((chunk) => JSON.parse(chunk.slice(6)));

  it('streams the current state, then every change in order, and ends at a terminal state', async () => {
    const hold = gate();
    fake.script('topics', async () => {
      await hold.opened;
      return { titles: ['a', 'b'] };
    });
    const { id } = await start('demo');
    await vi.waitFor(async () => expect((await job(id)).steps).toHaveLength(1));

    const response = request(app)
      .get(`/api/jobs/${id}/events`)
      .set('Authorization', auth.alice)
      .buffer(true)
      .parse((res, cb) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk));
        res.on('end', () => cb(null, body));
      })
      .then((r) => r);
    await vi.waitFor(() => expect(jobEvents.listenerCount(id)).toBe(1));
    hold.open();
    const res = await response;

    expect(res.headers['content-type']).toBe('text/event-stream');
    const stream = events(res.body);
    expect(stream[0]).toMatchObject({ status: 'running', steps: [{ name: 'subtopics', status: 'running' }] });
    expect(stream.at(-1)).toMatchObject({ status: 'done', progress: { done: 2, total: 2 } });
    const order = stream.map((e) => `${e.status}:${e.steps.map((s) => s.status).join(',')}:${e.progress?.done ?? 0}`);
    expect(order).toEqual([
      'running:running:0',
      'running:done:0',
      'running:done:1',
      'running:done,running:1',
      'running:done,done:1',
      'running:done,done:2',
      'done:done,done:2',
    ]);
    expect(jobEvents.listenerCount(id)).toBe(0);
  });

  it('sends a finished job once and closes; drops listeners when the client disconnects', async () => {
    const finished = await GenerationJob.create({ course: courseId, user: alice._id, type: 'demo', status: 'failed', costLimit: 4, error: 'x' });
    const once = await request(app).get(`/api/jobs/${finished.id}/events`).set('Authorization', auth.alice);
    expect(events(once.text)).toEqual([expect.objectContaining({ status: 'failed', error: 'x' })]);

    const waiting = await GenerationJob.create({ course: courseId, user: alice._id, type: 'demo', status: 'running', costLimit: 4 });
    const server = app.listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      await new Promise<void>((resolve) => {
        const req = httpRequest({ port, path: `/api/jobs/${waiting.id}/events`, headers: { authorization: auth.alice } }, (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        });
        req.end();
      });
      await vi.waitFor(() => expect(jobEvents.listenerCount(waiting.id)).toBe(0));
    } finally {
      server.close();
      await GenerationJob.deleteOne({ _id: waiting._id });
    }
  });
});
