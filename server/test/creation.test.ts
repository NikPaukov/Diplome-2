import type { CreationDto } from '@stezhka/shared';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { Course } from '../src/models/course';
import { GenerationJob } from '../src/models/generation-job';
import { LearnerProfile } from '../src/models/learner-profile';
import { Mastery } from '../src/models/mastery';
import { Module } from '../src/models/module';
import { updateSettings } from '../src/models/settings';
import type { ProviderRequest } from '../src/modules/llm/provider';
import { fake } from '../src/modules/llm/service';
import { moduleCount, timeModules } from '../src/modules/generation/syllabus';
import { bearer } from './auth';

const people = {
  alice: { sub: 'auth0|alice', email: 'alice@example.com', email_verified: true },
  bob: { sub: 'auth0|bob', email: 'bob@example.com', email_verified: true },
  carol: { sub: 'auth0|carol', email: 'carol@example.com', email_verified: true },
};
type Who = keyof typeof people;
const auth = {} as Record<Who, string>;

// 4 h/week × 3 weeks / 3 h per module → N_time = 4
const Q = {
  topic: 'Основи SQL',
  goal: 'Писати запити для щотижневих звітів',
  level: 'intermediate',
  hoursPerWeek: 4,
  weeks: 3,
  targetMastery: 0.8,
  language: 'uk',
};
const TOPICS = { topics: [{ title: 'SELECT' }, { title: 'JOIN' }, { title: 'GROUP BY' }] };
const option = (text: string, correct = false) => ({ text, correct });
const questions = (topics: string[]) =>
  topics.flatMap((topic) =>
    [1, 2].map((n) => ({ topic, question: `${topic} q${n}?`, options: [option('a', true), option('b'), option('c'), option('d')] })),
  );
const DIAGNOSTIC = { questions: questions(['t1', 't2', 't3']) };
const module = (title: string, topics: string[], hours = 3) => ({
  title,
  hours,
  objectives: topics.map((topic) => ({ text: `Use ${topic}`, topic })),
});
// nTopic 6 > N_time 4 → N = 4 and the "does not fit" warning
const SYLLABUS = {
  nTopic: 6,
  modules: [module('Вибірка', ['t1']), module("З'єднання", ['t2']), module('Групування', ['t3']), module('Звіти', ['t1', 't3'])],
  dropped: [],
};

const call = (method: 'get' | 'post' | 'put' | 'patch', url: string, who: Who = 'alice', body?: object) => {
  const req = request(app)[method](`/api${url}`).set('Authorization', auth[who]);
  return body ? req.send(body) : req;
};
const state = async (id: string): Promise<CreationDto> => (await call('get', `/courses/${id}/creation`)).body;
const idle = (id: string) =>
  vi.waitFor(async () => expect(await GenerationJob.exists({ course: id, status: { $in: ['queued', 'running'] } })).toBeNull(), {
    timeout: 5000,
    interval: 10,
  });
const lastPrompt = (step: string) => fake.requests.filter((r) => r.step === step).at(-1) as ProviderRequest;

async function createCourse(who: Who = 'alice') {
  const res = await call('post', '/courses', who, Q);
  expect(res.status).toBe(201);
  await idle(res.body.course.id);
  return res.body.course.id as string;
}
/** Stands in for the sources feature, which moves the course on after approval and indexing. */
const passSources = (id: string) => Course.updateOne({ _id: id, status: 'sources' }, { $set: { status: 'diagnostic' } });
async function atDiagnostic() {
  const id = await createCourse();
  await passSources(id);
  return id;
}
async function atSyllabus() {
  const id = await atDiagnostic();
  expect((await call('post', `/courses/${id}/diagnostic/skip`)).status).toBe(200);
  await idle(id);
  return id;
}

beforeAll(async () => {
  for (const [name, profile] of Object.entries(people)) {
    auth[name as Who] = await bearer(profile);
    await request(app).get('/api/users/me').set('Authorization', auth[name as Who]);
  }
});

beforeEach(async () => {
  fake.reset();
  fake.script('topics', TOPICS);
  fake.script('diagnostic', DIAGNOSTIC);
  fake.script('syllabus', SYLLABUS);
  await updateSettings({ maxCoursesPerUserPerDay: 1000, maxSyllabusRegenerations: 3, maxAttempts: 3 });
});

describe('questionnaire', () => {
  it('rejects invalid questionnaires with field errors', async () => {
    for (const bad of [
      { ...Q, topic: '' },
      { ...Q, goal: undefined },
      { ...Q, level: 'expert' },
      { ...Q, hoursPerWeek: 0 },
      { ...Q, weeks: 1.5 },
      { ...Q, targetMastery: 0.45 },
      { ...Q, targetMastery: 0.96 },
      { ...Q, language: 'de' },
    ]) {
      const res = await call('post', '/courses', 'alice', bad);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
    expect((await request(app).post('/api/courses').send(Q)).status).toBe(401);
  });

  it('creates a profile and a draft course, then extracts sub-topics and moves to sources', async () => {
    const res = await call('post', '/courses', 'alice', Q);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ course: { status: 'draft', title: Q.topic, targetMastery: 0.8 }, questionnaire: Q, job: { type: 'topics' } });
    const id = res.body.course.id;
    await idle(id);
    const s = await state(id);
    expect(s.course.status).toBe('sources');
    expect(s.course.topics).toEqual([{ id: 't1', title: 'SELECT' }, { id: 't2', title: 'JOIN' }, { id: 't3', title: 'GROUP BY' }]);
    expect(s.job).toBeNull();
    expect(await LearnerProfile.countDocuments({ _id: (await Course.findById(id))!.profile, topic: Q.topic, hoursPerWeek: 4 })).toBe(1);

    // NFR-16: learner text only in data blocks; the course language in the instructions
    const req = lastPrompt('topics');
    expect(req.system).not.toContain(Q.topic);
    expect(req.system).not.toContain(Q.goal);
    expect(req.system).toContain('Ukrainian');
    expect(req.prompt).toContain(Q.topic);
    expect(req.prompt).toContain(Q.goal);
  });

  it('re-asks for sub-topics when titles repeat or there are too few', async () => {
    fake.script('topics', { topics: [{ title: 'SELECT' }, { title: 'select' }, { title: 'JOIN' }] }, { topics: [{ title: 'A' }, { title: 'B' }] }, TOPICS);
    const id = await createCourse();
    expect((await state(id)).course.status).toBe('sources');
    const prompts = fake.requests.filter((r) => r.step === 'topics').map((r) => r.prompt);
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('duplicate title');
    expect(prompts[2]).toMatch(/topics: Too small/i);
  });

  it('stays a draft with a failed job when the model never answers well; the learner may then edit everything', async () => {
    fake.script('topics', { topics: [] });
    const res = await call('post', '/courses', 'alice', Q);
    const id = res.body.course.id;
    await idle(id);
    const s = await state(id);
    expect(s.course.status).toBe('draft');
    expect(s.job).toMatchObject({ type: 'topics', status: 'failed' });
    const edit = await call('patch', `/courses/${id}/questionnaire`, 'alice', { topic: 'Основи PostgreSQL', level: 'beginner' });
    expect(edit.status).toBe(200);
    expect(edit.body.questionnaire).toMatchObject({ topic: 'Основи PostgreSQL', level: 'beginner' });
    expect(edit.body.course.title).toBe('Основи PostgreSQL');
  });

  it('edits syllabus-shaping fields until approval; topic, level and language only in draft', async () => {
    const id = await createCourse();
    const ok = await call('patch', `/courses/${id}/questionnaire`, 'alice', { goal: 'Нова мета', weeks: 6, targetMastery: 0.9 });
    expect(ok.status).toBe(200);
    expect(ok.body.questionnaire).toMatchObject({ goal: 'Нова мета', weeks: 6, targetMastery: 0.9 });
    expect(ok.body.course.targetMastery).toBe(0.9);

    const locked = await call('patch', `/courses/${id}/questionnaire`, 'alice', { topic: 'Інше' });
    expect(locked.status).toBe(409);
    expect(locked.body).toMatchObject({ code: 'QUESTIONNAIRE_FIELD_LOCKED', details: { fields: ['topic'] } });
    expect((await call('patch', `/courses/${id}/questionnaire`, 'alice', { weeks: 0 })).status).toBe(400);
    expect((await call('patch', `/courses/${id}/questionnaire`, 'alice', { owner: 'x' })).status).toBe(400);

    await Course.updateOne({ _id: id }, { $set: { status: 'approved' } });
    expect((await call('patch', `/courses/${id}/questionnaire`, 'alice', { weeks: 8 })).body.code).toBe('QUESTIONNAIRE_LOCKED');
  });

  it('limits new courses per user per day', async () => {
    await updateSettings({ maxCoursesPerUserPerDay: 2 });
    await createCourse('carol');
    await createCourse('carol');
    const third = await call('post', '/courses', 'carol', Q);
    expect(third.status).toBe(429);
    expect(third.body).toMatchObject({ code: 'COURSE_LIMIT_REACHED', details: { limit: 2 } });
    expect((await call('get', '/courses', 'carol')).body.total).toBe(2);
    // Another learner is not affected
    expect((await call('post', '/courses', 'bob', Q)).status).toBe(201);
  });
});

describe('diagnostic', () => {
  it('is rejected before the sources step is done', async () => {
    const id = await createCourse();
    const res = await call('post', `/courses/${id}/diagnostic`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('WRONG_COURSE_STATUS');
    expect((await call('post', `/courses/${id}/diagnostic/skip`)).body.code).toBe('WRONG_COURSE_STATUS');
  });

  it('re-asks when a sub-topic has no questions or a question has no correct option; never sends answers', async () => {
    fake.script(
      'diagnostic',
      { questions: questions(['t1', 't2']) },
      { questions: questions(['t1', 't2', 't3']).map((q, i) => (i === 0 ? { ...q, options: q.options.map((o) => ({ ...o, correct: false })) } : q)) },
      DIAGNOSTIC,
    );
    const id = await atDiagnostic();
    const started = await call('post', `/courses/${id}/diagnostic`);
    expect(started.status).toBe(202);
    expect(started.body.job).toMatchObject({ type: 'diagnostic' });
    expect((await call('post', `/courses/${id}/diagnostic`)).body.code).toMatch(/JOB_IN_PROGRESS|DIAGNOSTIC_EXISTS/);
    await idle(id);

    const prompts = fake.requests.filter((r) => r.step === 'diagnostic').map((r) => r.prompt);
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('sub-topic "t3" has no questions');
    expect(prompts[2]).toContain('questions.0: exactly one option must be correct, found 0');
    expect(lastPrompt('diagnostic').system).toContain('intermediate');

    const s = await state(id);
    expect(s.job).toMatchObject({ type: 'diagnostic', status: 'done' });
    expect(s.diagnostic).toHaveLength(6);
    expect(s.diagnostic![0]).toEqual({ id: 'q1', topic: 't1', question: 't1 q1?', options: ['a', 'b', 'c', 'd'] });
    expect(JSON.stringify(s)).not.toMatch(/correct/);
    expect((await call('post', `/courses/${id}/diagnostic`)).body.code).toBe('DIAGNOSTIC_EXISTS');
  });

  it('grades on the server and sets initial mastery by formulas 3.2 / 3.3; then starts the syllabus', async () => {
    const id = await atDiagnostic();
    await call('post', `/courses/${id}/diagnostic`);
    await idle(id);
    expect((await call('post', `/courses/${id}/diagnostic/answers`, 'alice', { answers: { q1: 9 } })).status).toBe(400);
    expect((await call('post', `/courses/${id}/diagnostic/answers`, 'alice', { answers: { q99: 0 } })).status).toBe(400);

    // Option 0 is correct everywhere. t1: right, right; t2: right, wrong; t3: unanswered, "don't know".
    const res = await call('post', `/courses/${id}/diagnostic/answers`, 'alice', { answers: { q1: 0, q2: 0, q3: 0, q4: 2, q6: null } });
    expect(res.status).toBe(200);
    expect(res.body.course.status).toBe('syllabus');
    // Prior 0.4 (intermediate), slip 0.1, guess 1/4:
    // t1: 0.4 → 12/17 → (12/17·0.9)/((12/17·0.9)+(5/17·0.25)) = 10.8/12.05
    // t2: 0.4 → 12/17 → 8/33
    // t3: 0.4 → 4/49 → (0.4/49)/((0.4/49)+(45/49·0.75)) = 0.4/34.15
    const p = Object.fromEntries(res.body.mastery.map((m: { topic: string; probability: number }) => [m.topic, m.probability]));
    expect(p.t1).toBeCloseTo(10.8 / 12.05, 10);
    expect(p.t2).toBeCloseTo(8 / 33, 10);
    expect(p.t3).toBeCloseTo(0.4 / 34.15, 10);
    const t2 = await Mastery.findOne({ course: id, topic: 't2' }).orFail();
    expect(t2.history.map((h) => h.score)).toEqual([1, 0]);
    expect((await Course.findById(id))!.diagnostic.answers).toMatchObject({ q1: 0, q4: 2 });

    expect((await call('post', `/courses/${id}/diagnostic/answers`, 'alice', { answers: {} })).body.code).toBe('WRONG_COURSE_STATUS');
    await idle(id);
    const s = await state(id);
    expect(s.job).toMatchObject({ type: 'syllabus', status: 'done' });
    expect(s.syllabus?.modules).toHaveLength(4);
  });

  it('skip sets the self-assessment prior for every sub-topic', async () => {
    const id = await atDiagnostic();
    const res = await call('post', `/courses/${id}/diagnostic/skip`);
    expect(res.status).toBe(200);
    expect(res.body.course.status).toBe('syllabus');
    expect(res.body.mastery.map((m: { probability: number }) => m.probability)).toEqual([0.4, 0.4, 0.4]);
    expect(await Mastery.countDocuments({ course: id, history: { $size: 0 } })).toBe(3);
    expect((await call('post', `/courses/${id}/diagnostic/skip`)).status).toBe(409);
    expect(await Mastery.countDocuments({ course: id })).toBe(3);
  });

  it('can be skipped after generation failed (UC-4 alt 3a)', async () => {
    fake.script('diagnostic', { questions: questions(['t1']) });
    const id = await atDiagnostic();
    await call('post', `/courses/${id}/diagnostic`);
    await idle(id);
    expect((await state(id)).job).toMatchObject({ type: 'diagnostic', status: 'failed' });
    expect((await call('post', `/courses/${id}/diagnostic/answers`, 'alice', { answers: {} })).body.code).toBe('DIAGNOSTIC_NOT_READY');
    expect((await call('post', `/courses/${id}/diagnostic/skip`)).body.course.status).toBe('syllabus');
  });
});

describe('syllabus', () => {
  it('module count by formulas 3.6 and 3.7, bounded by 3 and 15', () => {
    expect(timeModules(4, 3, 3)).toBe(4);
    expect(timeModules(5, 2, 3)).toBe(3); // ⌊10/3⌋
    expect(timeModules(1, 2, 3)).toBe(0);
    expect(moduleCount(4, 6)).toBe(4);
    expect(moduleCount(10, 5)).toBe(5);
    expect(moduleCount(0, 5)).toBe(3);
    expect(moduleCount(10, 1)).toBe(3);
    expect(moduleCount(40, 30)).toBe(15);
  });

  it('stores the proposal with N_time, N_topic, N and the does-not-fit warning; prompt carries mastery and sources', async () => {
    const id = await atSyllabus();
    const { syllabus } = await state(id);
    expect(syllabus).toMatchObject({ nTime: 4, nTopic: 6, n: 4, fits: false, regenerationsLeft: 3, dropped: [] });
    expect(syllabus!.modules.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(syllabus!.modules[3].objectives).toEqual([
      { id: 'o4', text: 'Use t1', topic: 't1' },
      { id: 'o5', text: 'Use t3', topic: 't3' },
    ]);
    const req = lastPrompt('syllabus');
    expect(req.system).toContain('N_time = 4');
    expect(req.system).not.toContain(Q.goal);
    expect(req.prompt).toContain('"mastery":0.4');
    expect(req.prompt).toContain('No sources were approved.');
  });

  it('fits when N_topic ≤ N_time', async () => {
    fake.script('syllabus', { ...SYLLABUS, nTopic: 3, modules: SYLLABUS.modules.slice(0, 3) });
    const id = await atSyllabus();
    expect((await state(id)).syllabus).toMatchObject({ nTopic: 3, n: 3, fits: true });
  });

  it('re-asks on wrong module count, unknown, uncovered or doubly listed sub-topics and too many hours', async () => {
    fake.script(
      'syllabus',
      { ...SYLLABUS, modules: SYLLABUS.modules.slice(0, 3) },
      { ...SYLLABUS, modules: [...SYLLABUS.modules.slice(0, 3), module('X', ['t9'])] },
      { ...SYLLABUS, modules: [module('A', ['t1'], 5), module('B', ['t2'], 5), module('C', ['t1'], 5), module('D', ['t2'], 5)] },
    );
    const id = await atSyllabus();
    const prompts = fake.requests.filter((r) => r.step === 'syllabus').map((r) => r.prompt);
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('expected exactly 4 modules');
    expect(prompts[2]).toContain('unknown sub-topic id "t9"');
    const job = (await state(id)).job!;
    expect(job.status).toBe('failed');
    expect(job.error).toContain('sub-topic "t3" is neither covered nor dropped');
    expect(job.error).toContain('module hours add up to 20, more than the 12 available');

    fake.script('syllabus', { ...SYLLABUS, dropped: [{ topic: 't3', reason: 'Знає' }] }, SYLLABUS);
    await call('post', `/jobs/${job.id}/retry`);
    await idle(id);
    expect(fake.requests.at(-1)!.prompt).toContain('sub-topic "t3" is covered by objectives');
    expect((await state(id)).syllabus?.modules).toHaveLength(4);
  });

  it('accepts a deliberately dropped sub-topic', async () => {
    fake.script('syllabus', {
      nTopic: 3,
      modules: [module('A', ['t1']), module('B', ['t2']), module('C', ['t1', 't2'])],
      dropped: [{ topic: 't3', reason: 'Учень уже володіє' }],
    });
    const id = await atSyllabus();
    expect((await state(id)).syllabus?.dropped).toEqual([{ topic: 't3', reason: 'Учень уже володіє' }]);
  });

  it('lets the learner rename, reorder, remove modules and reword objectives, nothing else', async () => {
    const id = await atSyllabus();
    const { syllabus } = await state(id);
    const [m1, m2, , m4] = syllabus!.modules;
    const edit = {
      modules: [
        { id: m2.id, title: ' Зʼєднання таблиць ', objectives: m2.objectives.map((o) => ({ id: o.id, text: 'Писати JOIN' })) },
        { id: m1.id, title: m1.title, objectives: m1.objectives },
        { id: m4.id, title: m4.title, objectives: m4.objectives },
      ],
    };
    const res = await call('put', `/courses/${id}/syllabus`, 'alice', edit);
    expect(res.status).toBe(200);
    expect(res.body.syllabus.modules.map((m: { id: string }) => m.id)).toEqual(['m2', 'm1', 'm4']);
    expect(res.body.syllabus.modules[0]).toMatchObject({ title: 'Зʼєднання таблиць', hours: 3, objectives: [{ id: 'o2', text: 'Писати JOIN', topic: 't2' }] });

    const bad = (body: object) => call('put', `/courses/${id}/syllabus`, 'alice', body);
    expect((await bad({ modules: [{ id: 'm9', title: 'x', objectives: [] }] })).body.code).toBe('INVALID_SYLLABUS_EDIT');
    expect((await bad({ modules: [{ ...edit.modules[1], objectives: [] }] })).body.code).toBe('INVALID_SYLLABUS_EDIT');
    expect((await bad({ modules: [edit.modules[1], edit.modules[1]] })).body.code).toBe('INVALID_SYLLABUS_EDIT');
    expect((await bad({ modules: [{ ...edit.modules[1], objectives: [{ id: 'o1', text: 'x', topic: 't3' }] }] })).status).toBe(200);
    expect((await state(id)).syllabus!.modules[0].objectives[0].topic).toBe('t1');
    expect((await bad({ modules: [] })).body.code).toBe('VALIDATION_ERROR');
  });

  it('regenerates with a comment in a data block, up to the limit', async () => {
    await updateSettings({ maxSyllabusRegenerations: 1 });
    const id = await atSyllabus();
    const comment = 'Більше практики з JOIN';
    const res = await call('post', `/courses/${id}/syllabus`, 'alice', { comment });
    expect(res.status).toBe(202);
    expect(res.body.syllabus.regenerationsLeft).toBe(0);
    await idle(id);
    const req = lastPrompt('syllabus');
    expect(req.prompt).toContain(comment);
    expect(req.prompt).toContain('Вибірка'); // previous version
    expect(req.system).not.toContain(comment);

    const again = await call('post', `/courses/${id}/syllabus`, 'alice', { comment: 'ще' });
    expect(again.status).toBe(429);
    expect(again.body).toMatchObject({ code: 'SYLLABUS_REGENERATION_LIMIT', details: { limit: 1 } });
    expect((await call('post', `/courses/${id}/syllabus`, 'alice', { comment: 'x'.repeat(1001) })).status).toBe(400);
  });

  it('approval creates the modules exactly once, even on a double submit', async () => {
    const id = await atSyllabus();
    const [a, b] = await Promise.all([call('post', `/courses/${id}/syllabus/approve`), call('post', `/courses/${id}/syllabus/approve`)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const modules = await Module.find({ course: id }).sort({ order: 1 });
    expect(modules.map((m) => [m.order, m.title, m.kind, m.status])).toEqual([
      [1, 'Вибірка', 'main', 'locked'],
      [2, "З'єднання", 'main', 'locked'],
      [3, 'Групування', 'main', 'locked'],
      [4, 'Звіти', 'main', 'locked'],
    ]);
    expect(modules[3].objectives.map((o) => ({ id: o.id, text: o.text, topic: o.topic }))).toEqual([
      { id: 'o4', text: 'Use t1', topic: 't1' },
      { id: 'o5', text: 'Use t3', topic: 't3' },
    ]);
    expect((await state(id)).course.status).toBe('approved');
    expect((await call('post', `/courses/${id}/syllabus/approve`)).body.code).toBe('WRONG_COURSE_STATUS');
    expect((await call('post', `/courses/${id}/syllabus`)).body.code).toBe('WRONG_COURSE_STATUS');
    expect((await call('put', `/courses/${id}/syllabus`, 'alice', { modules: [{ id: 'm1', title: 'x', objectives: [] }] })).body.code).toBe('WRONG_COURSE_STATUS');

    const generate = await call('post', `/courses/${id}/generate`);
    expect(generate.status).toBe(501);
    expect(generate.body.code).toBe('CONTENT_GENERATION_NOT_IMPLEMENTED');
  });

  it('refuses to approve a syllabus that does not exist', async () => {
    fake.script('syllabus', { nTopic: 0 });
    const id = await atSyllabus();
    const res = await call('post', `/courses/${id}/syllabus/approve`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SYLLABUS_NOT_READY');
    expect(await Module.countDocuments({ course: id })).toBe(0);
    // Generating anew after a failure is free: it is not a regeneration
    fake.script('syllabus', SYLLABUS);
    expect((await call('post', `/courses/${id}/syllabus`)).status).toBe(202);
    await idle(id);
    expect((await state(id)).syllabus?.regenerationsLeft).toBe(3);
  });
});

describe('ownership', () => {
  it("hides every creation route of another learner's course behind 404", async () => {
    const id = await atSyllabus();
    const routes: [Parameters<typeof call>[0], string, object?][] = [
      ['get', `/courses/${id}/creation`],
      ['patch', `/courses/${id}/questionnaire`, { weeks: 2 }],
      ['post', `/courses/${id}/diagnostic`],
      ['post', `/courses/${id}/diagnostic/answers`, { answers: {} }],
      ['post', `/courses/${id}/diagnostic/skip`],
      ['post', `/courses/${id}/syllabus`, {}],
      ['put', `/courses/${id}/syllabus`, { modules: [{ id: 'm1', title: 'x', objectives: [] }] }],
      ['post', `/courses/${id}/syllabus/approve`],
      ['post', `/courses/${id}/generate`],
    ];
    for (const [method, url, body] of routes) {
      const res = await call(method, url, 'bob', body);
      expect(res.status, `${method} ${url}`).toBe(404);
      expect(res.body.code).toBe('COURSE_NOT_FOUND');
      expect((await request(app)[method](`/api${url}`)).status).toBe(401);
    }
    expect((await state(id)).course.status).toBe('syllabus');
  });
});
