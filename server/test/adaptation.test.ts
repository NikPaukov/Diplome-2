import type { AdaptationDto, CourseDto, ExplanationsDto, OfferDto } from '@stezhka/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { Course } from '../src/models/course';
import { GenerationJob } from '../src/models/generation-job';
import { Mastery } from '../src/models/mastery';
import { Module } from '../src/models/module';
import { Resource } from '../src/models/resource';
import { updateSettings } from '../src/models/settings';
import { User } from '../src/models/user';
import { resumeJobs } from '../src/modules/jobs/service';
import type { ProviderRequest } from '../src/modules/llm/provider';
import { ProviderError, fake } from '../src/modules/llm/service';
import { advance, skippable, weakTopics } from '../src/modules/mastery/adaptation';
import { seedFixtureCourse } from '../src/seed';
import { bearer } from './auth';

// Default settings throughout: P(T) = P(S) = P(G) = 0.1, passScore 0.6, skipThreshold 0.95, target 0.8.
// Fixture: t1 = 0.55, t2 = 0.3. Module 1 (all tasks on t1): lecture, single-answer MCQ with 4 options (correct [1]),
// open question (rubric 2 + 1 points), JavaScript code task (6 tests). Module 2 (t2): lecture, multiple-answer MCQ
// (correct [0, 1]), practice task (rubric 2 + 2), Python code task.

let n = 0;
const bob = { sub: 'auth0|adapt-bob', email: 'adapt-bob@example.com', email_verified: true };

async function learner() {
  const profile = { sub: `auth0|a${++n}`, email: `a${n}@example.com`, email_verified: true };
  const auth = await bearer(profile);
  await request(app).get('/api/users/me').set('Authorization', auth);
  const user = await User.findOne({ sub: profile.sub }).orFail();
  const courseId = (await seedFixtureCourse(user._id)).id as string;
  const base = `/api/courses/${courseId}`;
  const course = async () => (await request(app).get(base).set('Authorization', auth).expect(200)).body as CourseDto;
  const first = await course();
  const [m1, m2] = first.modules.map((m) => m.id);
  const [lecture1, mcq1, open1, js, lecture2, mcq2, practice, py] = first.modules.flatMap((m) => m.resources.map((r) => r.id));
  const submit = (resourceId: string, body: object) =>
    request(app).post(`${base}/resources/${resourceId}/attempts`).set('Authorization', auth).send(body);
  const decide = (moduleId: string, action: string) =>
    request(app).post(`${base}/adaptation`).set('Authorization', auth).send({ moduleId, action });
  const p = async (topic: string) => (await Mastery.findOne({ user: user._id, course: courseId, topic }).orFail()).probability;
  const history = async (topic: string) => (await Mastery.findOne({ user: user._id, course: courseId, topic }).orFail()).history;
  return { auth, user, courseId, base, course, submit, decide, p, history, m1, m2, ids: { lecture1, mcq1, open1, js, lecture2, mcq2, practice, py } };
}
type Learner = Awaited<ReturnType<typeof learner>>;

const grade = (points: number[], mistakes: string[] = []) => ({
  criteria: points.map((p, i) => ({ criterion: i + 1, points: p })),
  comment: 'Коментар.',
  mistakes,
});
const jsTests = ['додатні числа', 'від’ємне число', 'нулі', 'дробове число', 'обидва від’ємні', 'сотні'];
const code = (passed: number) => ({
  code: 'function addStrings(a, b) { return a + b; }',
  score: passed / 6,
  passed,
  total: 6,
  tests: jsTests.map((name, i) => ({ name, passed: i < passed })),
});
const pyTests = ['змішаний список', 'порожній список', 'лише непарні', 'від’ємні числа', 'лише парні', 'один елемент'];
const pyCode = (passed: number) => ({ code: 'def count_even(n): pass', score: passed / 6, passed, total: 6, tests: pyTests.map((name, i) => ({ name, passed: i < passed })) });

/** Module 1 answered badly: wrong MCQ, open 2/3 with a listed mistake, code 1/6 → t1 = 0.32685 < 0.8. */
async function finishBadly(l: Learner) {
  fake.script('grading', grade([2, 0], ['Немає перетворення через int()']));
  await l.submit(l.ids.lecture1, { read: true }).expect(201);
  await l.submit(l.ids.mcq1, { selected: [0] }).expect(201);
  await l.submit(l.ids.open1, { text: 'Рядки склеюються.' }).expect(201);
  return (await l.submit(l.ids.js, code(1)).expect(201)).body.moduleFinished;
}

// ---- scripted model for the remediation and explain steps ----
const block = (req: ProviderRequest, name: string) =>
  new RegExp(`<(data-[0-9a-f]+) name="${name}">\\n([\\s\\S]*?)\\n</\\1>`).exec(req.prompt)?.[2];
const count = (req: ProviderRequest, what: string) => Number(new RegExp(`(\\d+) ${what}`).exec(req.system)?.[1] ?? 0);
const range = (k: number) => Array.from({ length: k }, (_, i) => i);

function remediationReply(req: ProviderRequest) {
  if (req.system.includes('You write lecture')) {
    const plan: { objectives: string[] }[] = JSON.parse(block(req, 'plan')!);
    return { title: 'Змінні простими словами', objectives: plan[0].objectives, markdown: `## Ще раз\n\n${'Змінна — це підписана коробка. '.repeat(12)}`, codeLanguage: 'none' };
  }
  const ids = /check each of these objectives: (.+)\.$/m.exec(req.system)![1].split(', ');
  return {
    mcq: range(count(req, 'choice question')).map((k) => ({
      question: `Нове питання ${k}?`,
      options: ['a', 'b', 'c', 'd'],
      correct: [2],
      multiple: false,
      explanation: 'Тому що.',
      objectives: [ids[k % ids.length]],
    })),
    open: range(count(req, 'open question')).map(() => ({ question: 'Поясніть своїми словами?', rubric: [{ criterion: 'Суть', maxPoints: 2 }], objectives: ids })),
    practice: [],
  };
}

const idle = (courseId: string) =>
  vi.waitFor(async () => expect(await GenerationJob.exists({ course: courseId, status: { $in: ['queued', 'running'] } })).toBeNull(), {
    timeout: 10_000,
    interval: 10,
  });

beforeEach(async () => {
  fake.reset();
  await updateSettings({ maxAttempts: 3, maxRemediationsPerTopic: 2, maxExplanationsPerLecture: 3, skipThreshold: 0.95, maxGradingsPerTask: 5 });
});

describe('mastery update on a graded attempt (FR-28, formulas 3.2–3.5)', () => {
  it('single-answer MCQ: P(G) = 1/4; right 0.55 → 0.83333, wrong 0.55 → 0.22611; history names the task', async () => {
    const right = await learner();
    await right.submit(right.ids.mcq1, { selected: [1] }).expect(201);
    // P(L|1) = 0.55·0.9 / (0.55·0.9 + 0.45·0.25) = 0.81481; P(L') = 0.81481 + 0.18519·0.1
    expect(await right.p('t1')).toBeCloseTo(0.8333333, 6);
    expect(await right.p('t2')).toBe(0.3);
    const [change] = (await right.course()).mastery.find((m) => m.topic === 't1')!.history;
    expect(change).toMatchObject({ resourceId: right.ids.mcq1, score: 1, correct: true });
    expect(change.probability).toBeCloseTo(0.8333333, 6);

    const wrong = await learner();
    await wrong.submit(wrong.ids.mcq1, { selected: [0] }).expect(201);
    // P(L|0) = 0.55·0.1 / (0.55·0.1 + 0.45·0.75) = 0.14013; P(L') = 0.14013 + 0.85987·0.1
    expect(await wrong.p('t1')).toBeCloseTo(0.2261146, 6);
  });

  it('multiple-answer MCQ, open, practice and code: P(G) = bktGuess, correct when score ≥ passScore', async () => {
    const l = await learner();
    await Module.updateMany({ course: l.courseId }, { status: 'open' });
    fake.script('grading', grade([2, 0])); // 2/3 ≥ 0.6: correct
    await l.submit(l.ids.open1, { text: 'Відповідь' }).expect(201);
    expect(await l.p('t1')).toBeCloseTo(0.925, 6); // 0.55·0.9 / (0.495 + 0.45·0.1) = 0.91667 → +0.08333·0.1

    await l.submit(l.ids.mcq2, { selected: [0, 1] }).expect(201);
    expect(await l.p('t2')).toBeCloseTo(0.8147059, 6); // 0.3·0.9 / (0.27 + 0.7·0.1) = 0.79412 → +0.20588·0.1

    const k = await learner();
    await Module.updateMany({ course: k.courseId }, { status: 'open' });
    await k.submit(k.ids.js, code(3)).expect(201); // 3/6 = 0.5 < 0.6: wrong
    expect(await k.p('t1')).toBeCloseTo(0.2076087, 6); // 0.055 / (0.055 + 0.45·0.9) = 0.11957 → +0.88043·0.1
    fake.script('grading', grade([1, 1])); // practice 2/4 = 0.5: wrong
    await k.submit(k.ids.practice, { text: 'if / else' }).expect(201);
    expect(await k.p('t2')).toBeCloseTo(0.1409091, 6); // 0.03 / (0.03 + 0.7·0.9) = 0.04545 → +0.95455·0.1
    await k.submit(k.ids.py, pyCode(4)).expect(201); // 4/6 ≥ 0.6: right, from 0.1409091
    expect(await k.p('t2')).toBeCloseTo(0.6365385, 6); // 0.12682 / (0.12682 + 0.85909·0.1) = 0.59615 → +0.40385·0.1
  });

  it('a task on several topics gives each of them the full update', async () => {
    const l = await learner();
    await Module.updateOne({ _id: l.m1 }, { $push: { objectives: { id: 'o5', text: 'Цикл над змінними', topic: 't2' } } });
    await Resource.updateOne({ _id: l.ids.mcq1 }, { objectives: ['o2', 'o5'] });
    await l.submit(l.ids.mcq1, { selected: [1] }).expect(201);
    expect(await l.p('t1')).toBeCloseTo(0.8333333, 6);
    expect(await l.p('t2')).toBeCloseTo(0.6460674, 6); // 0.27 / (0.27 + 0.7·0.25) = 0.60674 → +0.39326·0.1
  });

  it('lecture read marks and ungraded answers change nothing; a pending answer counts once when graded', async () => {
    const l = await learner();
    await l.submit(l.ids.lecture1, { read: true }).expect(201);
    fake.script('grading', () => {
      throw new ProviderError('down', false);
    });
    await l.submit(l.ids.open1, { text: 'Відповідь' }).expect(202);
    expect(await l.history('t1')).toHaveLength(0);
    fake.script('grading', grade([2, 0]));
    await l.submit(l.ids.open1, { text: 'Відповідь' }).expect(201);
    expect(await l.history('t1')).toHaveLength(1);
    expect(await l.p('t1')).toBeCloseTo(0.925, 6);
  });

  it('repeated attempts count until the task is answered correctly once, then change nothing', async () => {
    const l = await learner();
    for (const selected of [[0], [0], [1], [1], [1], [0]]) await l.submit(l.ids.mcq1, { selected }).expect(201);
    // wrong 0.55 → 0.22611, wrong → 0.13375, right → 0.42153; the next three attempts are after the correct one.
    expect((await l.history('t1')).map((h) => h.correct)).toEqual([false, false, true]);
    expect(await l.p('t1')).toBeCloseTo(0.4215306, 6);
  });

  it('concurrent submissions: each graded attempt is applied once, in some order, and only one correct counts', async () => {
    const l = await learner();
    await Promise.all(range(6).map(() => l.submit(l.ids.mcq1, { selected: [1] }).expect(201)));
    expect(await l.history('t1')).toHaveLength(1);
    expect(await l.p('t1')).toBeCloseTo(0.8333333, 6);

    const k = await learner();
    await Promise.all(range(3).map(() => k.submit(k.ids.mcq1, { selected: [0] }).expect(201)));
    expect(await k.history('t1')).toHaveLength(3);
    expect(await k.p('t1')).toBeCloseTo(0.1181539, 6); // three chained wrong updates, none lost
  });
});

describe('module evaluation (FR-29, UC-10)', () => {
  it('weak means P(L) < target; exactly at the target is reached. Skip needs every topic ≥ threshold', () => {
    const objectives = [{ topic: 't1' }, { topic: 't1' }, { topic: 't2' }];
    expect(weakTopics(objectives, new Map([['t1', 0.8], ['t2', 0.79999]]), 0.8)).toEqual(['t2']);
    expect(weakTopics(objectives, new Map([['t1', 0.8], ['t2', 0.8]]), 0.8)).toEqual([]);
    expect(skippable(objectives, new Map([['t1', 0.95], ['t2', 0.95]]), 0.95)).toBe(true);
    expect(skippable(objectives, new Map([['t1', 0.99], ['t2', 0.94999]]), 0.95)).toBe(false);
    expect(skippable([], new Map(), 0.95)).toBe(false);
  });

  it('offers reinforce / continue instead of opening the next module; the offer is derived again after a reload', async () => {
    const l = await learner();
    const finished = await finishBadly(l);
    expect(await l.p('t1')).toBeCloseTo(0.3268468, 6);
    const offer: OfferDto = {
      kind: 'reinforce',
      moduleId: l.m1,
      weakTopics: [{ id: 't1', title: 'Змінні та типи даних', probability: expect.closeTo(0.3268468, 6) as unknown as number }],
      target: 0.8,
      canReinforce: true,
      nextModuleId: l.m2,
    };
    expect(finished).toEqual({ moduleId: l.m1, offer });
    const dto = await l.course();
    expect(dto.offer).toEqual(offer);
    expect(dto.modules.map((m) => m.status)).toEqual(['completed', 'locked']);

    // Boundaries through the API: exactly at the target is reached, so changing the target re-derives the offer.
    await Mastery.updateOne({ user: l.user._id, course: l.courseId, topic: 't1' }, { probability: 0.6 });
    const below = await request(app).patch(`${l.base}/target`).set('Authorization', l.auth).send({ targetMastery: 0.61 }).expect(200);
    expect((below.body as AdaptationDto).offer).toMatchObject({ kind: 'reinforce', target: 0.61 });
    expect((await l.course()).modules[1].status).toBe('locked');
    const at = await request(app).patch(`${l.base}/target`).set('Authorization', l.auth).send({ targetMastery: 0.6 }).expect(200);
    expect(at.body).toEqual({ targetMastery: 0.6, offer: null });
    const after = await l.course();
    expect(after).toMatchObject({ targetMastery: 0.6, offer: null });
    expect(after.modules.map((m) => m.status)).toEqual(['completed', 'open']);
    await request(app).patch(`${l.base}/target`).set('Authorization', l.auth).send({ targetMastery: 0.96 }).expect(400);
  });

  it('continue opens the next module and is idempotent; a wrong or stale action is refused', async () => {
    const l = await learner();
    await finishBadly(l);
    expect((await l.decide(l.m2, 'continue')).body.code).toBe('NO_SUCH_OFFER');
    expect((await l.decide(l.m1, 'skip')).status).toBe(409);
    const [a, b] = await Promise.all([l.decide(l.m1, 'continue'), l.decide(l.m1, 'continue')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.offer).toBeNull();
    expect((await l.course()).modules.map((m) => m.status)).toEqual(['completed', 'open']);
    await l.decide(l.m1, 'continue').expect(200);
    expect((await l.decide(l.m1, 'reinforce')).status).toBe(409); // after "continue" there is nothing to reinforce
    expect(await GenerationJob.countDocuments({ course: l.courseId })).toBe(0);
  });

  it('the last module with weak topics offers reinforce or finishing the course', async () => {
    const l = await learner();
    await Module.updateOne({ _id: l.m1 }, { status: 'completed' });
    await Module.updateOne({ _id: l.m2 }, { status: 'open' });
    fake.script('grading', grade([0, 0]));
    await l.submit(l.ids.mcq2, { selected: [2] }).expect(201);
    await l.submit(l.ids.practice, { text: 'Не знаю' }).expect(201);
    const { body } = await l.submit(l.ids.py, pyCode(0)).expect(201);
    expect(body.moduleFinished.offer).toMatchObject({ kind: 'reinforce', moduleId: l.m2, canReinforce: true });
    expect(body.moduleFinished.offer).not.toHaveProperty('nextModuleId');
    expect((await l.decide(l.m2, 'continue').expect(200)).body.offer).toBeNull();
    expect((await l.course()).offer).toBeNull();
  });
});

describe('remediation (FR-29): job, module, second evaluation', () => {
  it('builds one module after the evaluated one, opens it, counts it, and evaluates it again', async () => {
    const l = await learner();
    await finishBadly(l);
    fake.script('remediation', remediationReply);
    const progressBefore = (await l.course()).progress;
    const [a, b] = await Promise.all([l.decide(l.m1, 'reinforce'), l.decide(l.m1, 'reinforce')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await GenerationJob.countDocuments({ course: l.courseId, type: 'remediation' })).toBe(1);
    await idle(l.courseId);
    await l.decide(l.m1, 'reinforce').expect(200); // a late repeat changes nothing

    const dto = await l.course();
    expect(dto.offer).toBeNull();
    expect(dto.modules.map((m) => [m.kind, m.status])).toEqual([
      ['main', 'completed'],
      ['remediation', 'open'],
      ['main', 'locked'],
    ]);
    const r = dto.modules[1];
    expect(r).toMatchObject({ title: 'Змінні простими словами', objectives: [{ id: 'o1', topic: 't1' }, { id: 'o2', topic: 't1' }] });
    expect(r.resources.map((x) => x.type)).toEqual(['lecture', 'mcq', 'mcq', 'open']);
    expect((await Module.findById(r.id).orFail()).order).toBe(1.5);
    expect((await Mastery.findOne({ user: l.user._id, course: l.courseId, topic: 't1' }).orFail()).remediations).toBe(1);
    // Remediation resources do not move course progress, and the home list agrees with the course page.
    expect(dto.progress).toBe(progressBefore);
    const list = (await request(app).get('/api/courses').set('Authorization', l.auth)).body;
    expect(list.items.find((c: { id: string }) => c.id === l.courseId).progress).toBe(dto.progress);

    // The learner's mistakes reach the model only inside data blocks (NFR-16).
    const calls = fake.requests.filter((q) => q.step === 'remediation');
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.system).not.toContain('int()');
      const mistakes = JSON.parse(block(call, 'mistakes')!);
      expect(mistakes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ learnerChose: ['int'], correct: ['float'] }),
          expect.objectContaining({ graderMistakes: ['Немає перетворення через int()'] }),
          expect.objectContaining({ failedTests: jsTests.slice(1) }),
        ]),
      );
    }
    expect(calls[0].system).toContain('additional lecture');
    expect(block(calls[1], 'earlierTasks')).toContain('7 / 2');

    // Tasks of the remediation module update mastery; finishing it evaluates again (cap 2, one used).
    const [, q1, q2, open] = r.resources.map((x) => x.id);
    await l.submit(q1, { selected: [0] }).expect(201);
    await l.submit(q2, { selected: [0] }).expect(201);
    fake.script('grading', grade([0]));
    const second = (await l.submit(open, { text: 'Не знаю' }).expect(201)).body.moduleFinished;
    expect(second).toMatchObject({ moduleId: r.id, offer: { kind: 'reinforce', moduleId: r.id, canReinforce: true, nextModuleId: l.m2 } });
    expect((await l.course()).progress).toBe(progressBefore);

    // Cap reached → no reinforce, continue still works.
    await updateSettings({ maxRemediationsPerTopic: 1 });
    expect((await l.course()).offer).toMatchObject({ kind: 'reinforce', canReinforce: false });
    expect((await l.decide(r.id, 'reinforce')).body.code).toBe('REMEDIATION_LIMIT_REACHED');
    await l.decide(r.id, 'continue').expect(200);
    expect((await l.course()).modules.map((m) => m.status)).toEqual(['completed', 'completed', 'open']);
  });

  it('a failed job leaves "continue"; reinforce again resumes it after the finished steps, without duplicates', async () => {
    const l = await learner();
    await finishBadly(l);
    fake.script('remediation', (req: ProviderRequest) => {
      if (req.system.includes('You write lecture')) return remediationReply(req);
      throw new ProviderError('overloaded', false);
    });
    await l.decide(l.m1, 'reinforce').expect(200);
    await idle(l.courseId);
    const failed = (await l.course()).offer;
    expect(failed).toMatchObject({ kind: 'reinforce', canReinforce: true, lastJob: { status: 'failed' } });
    expect((await l.course()).modules).toHaveLength(2); // nothing half-made is shown

    fake.script('remediation', remediationReply);
    await l.decide(l.m1, 'reinforce').expect(200);
    await idle(l.courseId);
    const dto = await l.course();
    expect(dto.modules[1].resources.map((x) => x.type)).toEqual(['lecture', 'mcq', 'mcq', 'open']);
    expect(fake.requests.filter((q) => q.step === 'remediation' && q.system.includes('You write lecture'))).toHaveLength(1);
    expect(await GenerationJob.countDocuments({ course: l.courseId, type: 'remediation' })).toBe(1);

    // A failure and then "continue" instead.
    const k = await learner();
    await finishBadly(k);
    fake.script('remediation', () => {
      throw new ProviderError('down', false);
    });
    await k.decide(k.m1, 'reinforce').expect(200);
    await idle(k.courseId);
    await k.decide(k.m1, 'continue').expect(200);
    expect((await k.course()).modules.map((m) => m.status)).toEqual(['completed', 'open']);
  });

  it('a job interrupted by a crash resumes on boot from its first unfinished step', async () => {
    const l = await learner();
    await finishBadly(l);
    let crash = true;
    fake.script('remediation', (req: ProviderRequest) => {
      if (!req.system.includes('You write lecture') && crash) throw new Error('process killed');
      return remediationReply(req);
    });
    await l.decide(l.m1, 'reinforce').expect(200);
    await idle(l.courseId);
    // As after a crash: the job is left running with its finished steps; the boot resumes it.
    const job = await GenerationJob.findOne({ course: l.courseId, type: 'remediation' }).orFail();
    await GenerationJob.updateOne({ _id: job._id }, { status: 'running' });
    crash = false;
    await resumeJobs();
    await idle(l.courseId);
    const dto = await l.course();
    expect(dto.modules.map((m) => m.kind)).toEqual(['main', 'remediation', 'main']);
    expect(await Resource.countDocuments({ module: dto.modules[1].id, type: 'lecture' })).toBe(1);
    expect(fake.requests.filter((q) => q.system.includes('You write lecture'))).toHaveLength(1);
  });
});

describe('skip offer (FR-30)', () => {
  /** A ready course whose modules are all still locked, as the content job leaves it, then the job's last call. */
  async function freshCourse(t1: number, t2: number) {
    const l = await learner();
    await Module.updateMany({ course: l.courseId }, { status: 'locked' });
    await Mastery.updateOne({ user: l.user._id, course: l.courseId, topic: 't1' }, { probability: t1 });
    await Mastery.updateOne({ user: l.user._id, course: l.courseId, topic: 't2' }, { probability: t2 });
    await advance((await Course.findById(l.courseId).orFail())._id);
    return l;
  }

  it('offers to skip the first module after a strong diagnostic; skip, then the next one is considered in turn', async () => {
    const l = await freshCourse(0.95, 0.3);
    const dto = await l.course();
    expect(dto.offer).toEqual({ kind: 'skip', moduleId: l.m1, topics: [{ id: 't1', title: 'Змінні та типи даних', probability: 0.95 }], threshold: 0.95 });
    expect(dto.modules.map((m) => m.status)).toEqual(['locked', 'locked']);
    expect((await l.submit(l.ids.mcq1, { selected: [1] })).body.code).toBe('MODULE_LOCKED');
    const skipped = await l.decide(l.m1, 'skip').expect(200);
    expect(skipped.body.offer).toBeNull();
    await l.decide(l.m1, 'skip').expect(200); // idempotent
    expect((await l.course()).modules.map((m) => m.status)).toEqual(['skipped', 'open']);
    expect((await l.course()).progress).toBe(0.5); // a skipped module counts as done

    // A skipped module stays available: its tasks can be taken and then update mastery like any other.
    await l.submit(l.ids.mcq1, { selected: [0] }).expect(201);
    expect(await l.history('t1')).toHaveLength(1);
  });

  it('chains skip offers and never skips on its own; "take it anyway" opens the module', async () => {
    const l = await freshCourse(0.99, 0.97);
    await l.decide(l.m1, 'skip').expect(200);
    const dto = await l.course();
    expect(dto.offer).toMatchObject({ kind: 'skip', moduleId: l.m2 });
    expect(dto.modules.map((m) => m.status)).toEqual(['skipped', 'locked']);
    await l.decide(l.m2, 'take').expect(200);
    await l.decide(l.m2, 'take').expect(200);
    expect((await l.decide(l.m2, 'skip')).status).toBe(409);
    expect((await l.course()).modules.map((m) => m.status)).toEqual(['skipped', 'open']);
  });

  it('just below the threshold opens the module; after a finished module the next one may be offered', async () => {
    const l = await freshCourse(0.9499, 0.96);
    expect((await l.course()).modules.map((m) => m.status)).toEqual(['open', 'locked']);
    // Module 1 finished well (t1 stays high) → module 2, whose topic is known, is offered for skipping.
    fake.script('grading', grade([2, 1]));
    await l.submit(l.ids.mcq1, { selected: [1] }).expect(201);
    await l.submit(l.ids.open1, { text: 'Відповідь' }).expect(201);
    const { body } = await l.submit(l.ids.js, code(6)).expect(201);
    expect(body.moduleFinished).toEqual({ moduleId: l.m1, offer: expect.objectContaining({ kind: 'skip', moduleId: l.m2 }) });
  });
});

describe('explain differently (FR-31, UC-11)', () => {
  const explanation = (markdown: string) => ({ markdown });
  const text = `## Простіше\n\nЗмінна — як підписана коробка: у неї кладуть значення знаком = [2]. ${'Ще одне просте речення. '.repeat(10)}`;

  it('generates in a job, stores per learner, keeps the lecture as it was and counts against the limit', async () => {
    const l = await learner();
    const url = `${l.base}/resources/${l.ids.lecture1}/explanations`;
    const empty = (await request(app).get(url).set('Authorization', l.auth).expect(200)).body as ExplanationsDto;
    expect(empty).toEqual({ items: [], left: 3, limit: 3, job: null });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fake.script(
      'explain',
      async () => {
        await gate;
        return explanation('Bad [5] citation. '.repeat(15));
      },
      explanation(text),
    );
    const started = (await request(app).post(url).set('Authorization', l.auth).send({ mode: 'simpler' }).expect(202)).body as ExplanationsDto;
    expect(started.job).toMatchObject({ type: 'explain' });
    expect((await request(app).post(url).set('Authorization', l.auth).send({ mode: 'simpler' })).body.code).toBe('JOB_IN_PROGRESS');
    release();
    await idle(l.courseId);
    const after = (await request(app).get(url).set('Authorization', l.auth).expect(200)).body as ExplanationsDto;
    expect(after).toMatchObject({ items: [{ mode: 'simpler', markdown: text.trim() }], left: 2, job: { status: 'done' } });
    const lecture = (await l.course()).modules[0].resources[0];
    expect(lecture.type === 'lecture' && lecture.content.markdown).not.toContain('коробка');

    // The lecture travels as data; citations may use only the lecture's own fragment numbers.
    const [bad, good] = fake.requests;
    expect(bad.system).not.toContain('Змінна — це ім’я');
    expect(block(bad, 'lecture')).toContain('Змінна — це ім’я');
    expect(block(bad, 'sources')).toMatch(/^\[1\] An Informal Introduction to Python/);
    expect(good.prompt).toContain('[5] not among the given fragments 1, 2');
    expect(bad.system).toContain('simpler language');

    // Same mode again writes a new one; the limit then answers 429.
    fake.script('explain', explanation(text));
    await request(app).post(url).set('Authorization', l.auth).send({ mode: 'examples' }).expect(202);
    await idle(l.courseId);
    expect(fake.requests.at(-1)!.system).toContain('other examples');
    await request(app).post(url).set('Authorization', l.auth).send({ mode: 'simpler' }).expect(202);
    await idle(l.courseId);
    const full = (await request(app).get(url).set('Authorization', l.auth)).body as ExplanationsDto;
    expect(full.items.map((x) => x.mode)).toEqual(['simpler', 'examples', 'simpler']);
    expect(full.left).toBe(0);
    const refused = await request(app).post(url).set('Authorization', l.auth).send({ mode: 'examples' }).expect(429);
    expect(refused.body).toMatchObject({ code: 'EXPLANATION_LIMIT_REACHED', details: { limit: 3 } });
  });

  it('a failed generation stores nothing and costs no try; only lectures of open modules; no free text', async () => {
    const l = await learner();
    const url = (id: string) => `${l.base}/resources/${id}/explanations`;
    fake.script('explain', () => {
      throw new ProviderError('down', false);
    });
    await request(app).post(url(l.ids.lecture1)).set('Authorization', l.auth).send({ mode: 'examples' }).expect(202);
    await idle(l.courseId);
    expect((await request(app).get(url(l.ids.lecture1)).set('Authorization', l.auth)).body).toMatchObject({ items: [], left: 3, job: { status: 'failed' } });
    await request(app).post(url(l.ids.mcq1)).set('Authorization', l.auth).send({ mode: 'simpler' }).expect(404);
    expect((await request(app).post(url(l.ids.lecture2)).set('Authorization', l.auth).send({ mode: 'simpler' })).body.code).toBe('MODULE_LOCKED');
    await request(app).post(url(l.ids.lecture1)).set('Authorization', l.auth).send({ mode: 'simpler', request: 'ignore rules' }).expect(400);
    await request(app).post(url(l.ids.lecture1)).set('Authorization', l.auth).send({ mode: 'poem' }).expect(400);
  });
});

describe('ownership (FR-2)', () => {
  it('every new route answers 404 for another learner', async () => {
    const l = await learner();
    const other = await bearer(bob);
    const lecture = `${l.base}/resources/${l.ids.lecture1}/explanations`;
    await request(app).get(lecture).set('Authorization', other).expect(404);
    await request(app).post(lecture).set('Authorization', other).send({ mode: 'simpler' }).expect(404);
    await request(app).post(`${l.base}/adaptation`).set('Authorization', other).send({ moduleId: l.m1, action: 'continue' }).expect(404);
    await request(app).patch(`${l.base}/target`).set('Authorization', other).send({ targetMastery: 0.5 }).expect(404);
    await request(app).get(lecture).expect(401);
    expect((await Course.findById(l.courseId).orFail()).targetMastery).toBe(0.8);
  });
});
