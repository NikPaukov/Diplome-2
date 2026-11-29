import { CoursePreviewDto, type LectureContent } from '@stezhka/shared';
import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { Attempt } from '../src/models/attempt';
import { Chunk } from '../src/models/chunk';
import { Course } from '../src/models/course';
import { Explanation } from '../src/models/explanation';
import { GenerationJob } from '../src/models/generation-job';
import { LearnerProfile } from '../src/models/learner-profile';
import { Mastery } from '../src/models/mastery';
import { Module } from '../src/models/module';
import { Resource } from '../src/models/resource';
import { SourceDocument } from '../src/models/source-document';
import { User } from '../src/models/user';
import { deleteCourse } from '../src/modules/courses/service';
import { MAX_JOINS_PER_DAY } from '../src/modules/courses/sharing';
import { seedFixtureCourse } from '../src/seed';
import { bearer } from './auth';

const people = {
  alice: { sub: 'auth0|alice', email: 'alice@example.com', email_verified: true },
  bob: { sub: 'auth0|bob', email: 'bob@example.com', email_verified: true },
  carol: { sub: 'auth0|carol', email: 'carol@example.com', email_verified: true },
  dave: { sub: 'auth0|dave', email: 'dave@example.com', email_verified: true },
};
type Who = keyof typeof people;
const auth = {} as Record<Who, string>;
const ids = {} as Record<Who, Types.ObjectId>;

const call = (method: 'get' | 'post' | 'put', url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api${url}`);
  if (who) req.set('Authorization', auth[who]);
  return body ? req.send(body) : req;
};
const publish = (id: string, visibility: string, who: Who = 'alice') => call('put', `/courses/${id}/visibility`, who, { visibility });
const JOIN = { level: 'intermediate', targetMastery: 0.9 };

// Every kind of data a guest or joiner must never get, attached to the fixture course.
const SECRET = {
  goal: 'Навчитися писати невеликі скрипти', // part of the fixture's questionnaire goal
  remediation: 'Додатковий модуль про змінні',
  explanation: 'Пояснення іншими словами для автора',
  uploadTitle: 'Конспект автора.pdf',
  uploadText: 'Приватний конспект автора про змінні',
};
let courseId: string;
let uploadChunkId: string;
let webChunkIds: string[];

async function seedRich(owner: Types.ObjectId) {
  const course = await seedFixtureCourse(owner);
  const upload = await SourceDocument.create({ course: course._id, origin: 'upload', title: SECRET.uploadTitle, status: 'indexed', chunkCount: 1 });
  const chunk = await Chunk.create({ course: course._id, source: upload._id, order: 0, text: SECRET.uploadText, embedding: [0.6, 0.8] });
  const lecture = await Resource.findOne({ course: course._id, type: 'lecture', order: 1 }).sort({ createdAt: 1 }).orFail();
  const content = lecture.content as LectureContent;
  lecture.content = { markdown: `${content.markdown}\n\nЗа конспектом автора [3].`, citations: [...content.citations, { n: 3, chunkId: chunk.id }] };
  await lecture.save();
  const m1 = await Module.findOne({ course: course._id, order: 1 }).orFail();
  await Module.updateOne({ _id: m1._id }, { status: 'completed' });
  await Module.updateOne({ course: course._id, order: 2 }, { status: 'open' });
  const rem = await Module.create({ course: course._id, order: 1.5, title: SECRET.remediation, kind: 'remediation', status: 'completed' });
  await Resource.create({ course: course._id, module: rem._id, order: 1, type: 'lecture', objectives: [], content: { markdown: 'Remediation text', citations: [] } });
  await Attempt.create({ user: owner, course: course._id, resource: lecture._id, answer: { read: true }, score: 1, status: 'graded' });
  await Explanation.create({ user: owner, course: course._id, resource: lecture._id, mode: 'simpler', markdown: SECRET.explanation });
  await GenerationJob.create({ course: course._id, type: 'content', status: 'done', costLimit: 1 });
  await Course.updateOne({ _id: course._id }, { diagnostic: { questions: [] }, syllabus: { regenerations: 2 } });
  return { course, uploadChunkId: chunk.id as string };
}

beforeAll(async () => {
  for (const who of Object.keys(people) as Who[]) {
    auth[who] = await bearer(people[who]);
    await call('get', '/users/me', who);
    ids[who] = (await User.findOne({ sub: people[who].sub }).orFail())._id;
  }
  const seeded = await seedRich(ids.alice);
  courseId = seeded.course.id;
  uploadChunkId = seeded.uploadChunkId;
  webChunkIds = (await Chunk.find({ course: courseId, source: { $in: (await SourceDocument.distinct('_id', { course: courseId, origin: 'web' })) as Types.ObjectId[] } })).map((c) => c.id);
});

afterEach(() => vi.restoreAllMocks());

describe('visibility (UC-13)', () => {
  it('is set by the owner only and needs a ready course', async () => {
    expect((await publish(courseId, 'public', 'bob')).status).toBe(404);
    expect((await call('put', `/courses/${courseId}/visibility`, undefined, { visibility: 'public' })).status).toBe(401);
    expect((await publish(courseId, 'everyone')).status).toBe(400);

    await Course.updateOne({ _id: courseId }, { status: 'generating' });
    expect((await publish(courseId, 'link')).body.code).toBe('COURSE_NOT_READY');
    expect((await publish(courseId, 'private')).status).toBe(200);
    await Course.updateOne({ _id: courseId }, { status: 'ready' });

    const sharing = await call('get', `/courses/${courseId}/sharing`, 'alice');
    expect(sharing.body).toEqual({ visibility: 'private', hiddenByAdmin: false, canShare: true });
  });

  it('link creates an unguessable token, regeneration invalidates the old one, private drops it', async () => {
    const link = await publish(courseId, 'link');
    expect(link.status).toBe(200);
    const token = link.body.shareToken as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect((await call('get', `/shared/${token}`)).status).toBe(200);
    // Not in the catalogue while only shared by link
    expect((await call('get', `/catalog/${courseId}`)).status).toBe(404);

    const again = await call('post', `/courses/${courseId}/share-token`, 'alice');
    expect(again.body.shareToken).not.toBe(token);
    expect((await call('get', `/shared/${token}`)).status).toBe(404);
    expect((await call('get', `/shared/${again.body.shareToken}`)).status).toBe(200);

    // link → public keeps the link working
    const pub = await publish(courseId, 'public');
    expect(pub.body.shareToken).toBe(again.body.shareToken);
    expect((await call('get', `/shared/${again.body.shareToken}`)).status).toBe(200);
    expect((await call('get', `/catalog/${courseId}`)).status).toBe(200);

    const priv = await publish(courseId, 'private');
    expect(priv.body.shareToken).toBeUndefined();
    expect((await call('get', `/shared/${again.body.shareToken}`)).status).toBe(404);
    expect((await call('get', `/catalog/${courseId}`)).status).toBe(404);
    expect((await call('post', `/courses/${courseId}/share-token`, 'alice')).body.code).toBe('COURSE_PRIVATE');
    expect((await call('get', '/shared/not-a-token')).status).toBe(404);
  });
});

describe('preview (FR-34)', () => {
  it('is open to guests and holds only the allow-listed fields', async () => {
    await publish(courseId, 'public');
    const res = await call('get', `/catalog/${courseId}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      title: 'Основи Python',
      language: 'uk',
      level: 'beginner',
      topics: ['Змінні та типи даних', 'Умови та цикли'],
      moduleCount: 2,
      modules: [
        {
          title: 'Змінні та базові типи даних',
          objectives: ['Пояснити, що таке змінна, і створити її за допомогою присвоєння', 'Розрізняти типи int, float, str і bool та перетворювати значення між ними'],
        },
        { title: 'Умови та цикли', objectives: ['Записувати розгалуження за допомогою if / elif / else', 'Використовувати цикли for і while для повторення дій'] },
      ],
    });
    const text = JSON.stringify(res.body);
    for (const secret of [...Object.values(SECRET), 'Remediation text', 'probability', 'progress', 'targetMastery', 'status', 'chunkId', '7 / 2']) {
      expect(text).not.toContain(secret);
    }
    const token = (await call('get', `/courses/${courseId}/sharing`, 'alice')).body.shareToken;
    expect((await call('get', `/shared/${token}`)).body).toEqual(res.body);
  });

  it('the schema strips keys outside the allow-list', () => {
    const parsed = CoursePreviewDto.parse({ title: 't', language: 'en', level: 'advanced', topics: [], moduleCount: 0, modules: [], goal: 'x', mastery: [] });
    expect(Object.keys(parsed).sort()).toEqual(['language', 'level', 'moduleCount', 'modules', 'title', 'topics']);
  });

  it('an admin-hidden course leaves the catalogue but its share link still works', async () => {
    await Course.updateOne({ _id: courseId }, { hiddenByAdmin: true });
    expect((await call('get', `/catalog/${courseId}`)).status).toBe(404);
    expect((await call('post', `/catalog/${courseId}/join`, 'carol', JOIN)).status).toBe(404);
    expect((await call('get', '/catalog')).body.items.map((i: { id: string }) => i.id)).not.toContain(courseId);
    const token = (await call('get', `/courses/${courseId}/sharing`, 'alice')).body;
    expect(token.hiddenByAdmin).toBe(true);
    expect((await call('get', `/shared/${token.shareToken}`)).status).toBe(200);
    await Course.updateOne({ _id: courseId }, { hiddenByAdmin: false });
  });
});

describe('catalogue search (FR-34)', () => {
  const made: Record<string, string> = {};
  beforeAll(async () => {
    const make = async (key: string, title: string, topics: string[], language: 'uk' | 'en', level: string, visibility = 'public') => {
      const course = await seedFixtureCourse(ids.carol);
      await LearnerProfile.updateOne({ _id: course.profile }, { level });
      await Course.updateOne({ _id: course._id }, { title, language, topics: topics.map((t, i) => ({ id: `t${i}`, title: t })) });
      if (visibility !== 'private') expect((await publish(course.id, visibility, 'carol')).status).toBe(200);
      made[key] = course.id;
    };
    await make('sql', 'Основи SQL', ['Вибірка даних', 'З’єднання таблиць'], 'uk', 'intermediate');
    await make('js', 'JavaScript for beginners', ['Closures', 'Promises'], 'en', 'beginner');
    await make('regex', 'Regular expressions (.*) in C++', ['Quantifiers'], 'en', 'advanced');
    await make('private', 'Private SQL notes', ['SQL'], 'en', 'beginner', 'private');
    await make('link', 'Linked SQL notes', ['SQL'], 'en', 'beginner', 'link');
    await make('hidden', 'Hidden SQL course', ['SQL'], 'en', 'beginner');
    await Course.updateOne({ _id: made.hidden }, { hiddenByAdmin: true });
  });
  const search = async (query: string) => {
    const res = await call('get', `/catalog?${query}`);
    expect(res.status).toBe(200);
    return res.body;
  };
  const found = async (query: string) => (await search(query)).items.map((i: { id: string }) => i.id);

  it('lists public courses only, newest first, as cards', async () => {
    const all = await search('');
    expect(all.items.map((i: { id: string }) => i.id)).toEqual([made.regex, made.js, made.sql, courseId]);
    expect(all.total).toBe(4);
    expect(all.items[2]).toEqual({
      id: made.sql,
      title: 'Основи SQL',
      language: 'uk',
      level: 'intermediate',
      topics: ['Вибірка даних', 'З’єднання таблиць'],
      moduleCount: 2,
    });
  });

  it('searches titles and sub-topics case-insensitively in Ukrainian and English', async () => {
    expect(await found('q=sql')).toEqual([made.sql]);
    expect(await found(`q=${encodeURIComponent('ОСНОВИ')}`)).toEqual([made.sql, courseId]);
    expect(await found(`q=${encodeURIComponent('цикл')}`)).toEqual([courseId]); // topic "Умови та цикли"
    expect(await found(`q=${encodeURIComponent('з’єднання')}`)).toEqual([made.sql]);
    expect(await found('q=promise')).toEqual([made.js]);
    expect(await found('q=nothing-like-this')).toEqual([]);
  });

  it('treats regex metacharacters as text', async () => {
    expect(await found(`q=${encodeURIComponent('(.*)')}`)).toEqual([made.regex]);
    expect(await found(`q=${encodeURIComponent('C++')}`)).toEqual([made.regex]);
    expect(await found(`q=${encodeURIComponent('.*')}`)).toEqual([made.regex]);
    expect(await found(`q=${encodeURIComponent('(a+)+$')}`)).toEqual([]);
    expect(await found(`q=${encodeURIComponent('[')}`)).toEqual([]);
    expect((await call('get', `/catalog?q=${'a'.repeat(101)}`)).status).toBe(400);
  });

  it('filters by language and level and paginates', async () => {
    expect(await found('language=uk')).toEqual([made.sql, courseId]);
    expect(await found('level=beginner')).toEqual([made.js, courseId]);
    expect(await found('language=en&level=advanced')).toEqual([made.regex]);
    const page2 = await search('limit=3&page=2');
    expect(page2).toMatchObject({ total: 4, page: 2, limit: 3 });
    expect(page2.items.map((i: { id: string }) => i.id)).toEqual([courseId]);
    expect((await search('page=9')).items).toEqual([]);
    expect((await call('get', '/catalog?level=expert')).status).toBe(400);
  });
});

describe('join (FR-35, UC-14)', () => {
  let copyId: string;

  it('needs a signed-in learner and rejects the owner', async () => {
    expect((await call('post', `/catalog/${courseId}/join`, undefined, JOIN)).status).toBe(401);
    expect((await call('post', `/catalog/${courseId}/join`, 'alice', JOIN)).body.code).toBe('OWN_COURSE');
    expect((await call('post', `/catalog/${courseId}/join`, 'bob', { level: 'intermediate', targetMastery: 0.2 })).status).toBe(400);
  });

  it('leaves nothing behind when the copy fails half-way', async () => {
    const before = await Promise.all([Course, LearnerProfile, Module, SourceDocument, Chunk, Mastery].map((m) => (m as typeof Course).countDocuments()));
    vi.spyOn(Resource, 'insertMany').mockRejectedValueOnce(new Error('disk full'));
    expect((await call('post', `/catalog/${courseId}/join`, 'bob', JOIN)).status).toBe(500);
    const after = await Promise.all([Course, LearnerProfile, Module, SourceDocument, Chunk, Mastery].map((m) => (m as typeof Course).countDocuments()));
    expect(after).toEqual(before);
    expect(await Course.exists({ owner: ids.bob })).toBeNull();
  });

  it('copies the base course, collection by collection', async () => {
    const res = await call('post', `/catalog/${courseId}/join`, 'bob', JOIN);
    expect(res.status).toBe(201);
    expect(res.body.existing).toBe(false);
    copyId = res.body.courseId;
    const original = await Course.findById(courseId).orFail();
    const copy = await Course.findById(copyId).orFail();

    // Course
    expect(copy.owner.equals(ids.bob)).toBe(true);
    expect(String(copy.sourceCourse)).toBe(courseId);
    expect(copy).toMatchObject({ visibility: 'private', status: 'ready', targetMastery: 0.9, title: original.title, language: 'uk', grounded: true, hiddenByAdmin: false });
    expect(copy.shareToken).toBeUndefined();
    expect(copy.diagnostic).toBeUndefined();
    expect(copy.syllabus).toBeUndefined();
    expect(copy.topics.map((t) => t.id)).toEqual(['t1', 't2']);

    // LearnerProfile
    const profile = await LearnerProfile.findById(copy.profile).orFail();
    expect(profile).toMatchObject({ topic: 'Основи Python', level: 'intermediate', language: 'uk', hoursPerWeek: 4, weeks: 4 });
    expect(profile.user.equals(ids.bob)).toBe(true);
    expect(profile.goal).not.toContain(SECRET.goal);

    // Module: main only, renumbered, statuses reset
    const modules = await Module.find({ course: copyId }).sort({ order: 1 });
    expect(modules.map((m) => [m.order, m.kind, m.status, m.title])).toEqual([
      [1, 'main', 'open', 'Змінні та базові типи даних'],
      [2, 'main', 'locked', 'Умови та цикли'],
    ]);

    // Resource: same content, version 1, no remediation resource
    const originalMain = (await Module.distinct('_id', { course: courseId, kind: 'main' })) as Types.ObjectId[];
    const src = await Resource.find({ module: { $in: originalMain } }).sort({ order: 1 });
    const dst = await Resource.find({ course: copyId }).sort({ order: 1 });
    expect(dst).toHaveLength(src.length);
    expect(dst.every((r) => r.version === 1)).toBe(true);
    expect(dst.every((r) => modules.some((m) => m._id.equals(r.module)))).toBe(true);
    const mcq = (rs: typeof src) => rs.filter((r) => r.type !== 'lecture').map((r) => JSON.stringify(r.content)).sort();
    expect(mcq(dst)).toEqual(mcq(src));

    // SourceDocument + Chunk: web only, embeddings kept
    const sources = await SourceDocument.find({ course: copyId });
    expect(sources.map((s) => [s.origin, s.title])).toEqual([['web', 'An Informal Introduction to Python']]);
    const chunks = await Chunk.find({ course: copyId }).sort({ order: 1 });
    expect(chunks.map((c) => c.text)).toEqual((await Chunk.find({ _id: { $in: webChunkIds } }).sort({ order: 1 })).map((c) => c.text));
    expect(chunks.every((c) => c.source.equals(sources[0]._id))).toBe(true);
    expect(JSON.stringify(chunks)).not.toContain(SECRET.uploadText);

    // Citations re-pointed to the copied web chunks; the uploaded one keeps an id that resolves to nothing here
    const lecture = dst.find((r) => r.type === 'lecture' && (r.content as LectureContent).citations.length)!;
    const citations = (lecture.content as LectureContent).citations;
    expect(citations.slice(0, 2).every((c) => chunks.some((ch) => ch.id === c.chunkId))).toBe(true);
    expect(citations[2]).toEqual({ n: 3, chunkId: uploadChunkId });

    // Mastery from the joiner's self-assessed level; nothing of the author's
    const mastery = await Mastery.find({ course: copyId }).sort({ topic: 1 });
    expect(mastery.map((m) => [m.topic, m.probability, String(m.user)])).toEqual([
      ['t1', 0.4, String(ids.bob)],
      ['t2', 0.4, String(ids.bob)],
    ]);
    for (const model of [Attempt, Explanation, GenerationJob] as Model<any>[]) expect(await model.countDocuments({ course: copyId })).toBe(0);
  });

  it('the copy works on the course page, without the author progress', async () => {
    const res = await call('get', `/courses/${copyId}`, 'bob');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ visibility: 'private', progress: 0, targetMastery: 0.9 });
    expect(res.body.modules.map((m: { status: string }) => m.status)).toEqual(['open', 'locked']);
    const lecture = res.body.modules[0].resources[0];
    expect(lecture.done).toBe(false);
    expect(lecture.content.references).toEqual([
      expect.objectContaining({ n: 1, title: 'An Informal Introduction to Python', excerpt: expect.stringContaining('calculator') }),
      expect.objectContaining({ n: 2, title: 'An Informal Introduction to Python' }),
      { n: 3 },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(SECRET.explanation);

    const list = await call('get', '/courses', 'bob');
    expect(list.body.items).toEqual([expect.objectContaining({ id: copyId, copied: true, moduleCount: 2 })]);
    expect((await call('get', '/courses', 'alice')).body.items.find((i: { id: string }) => i.id === courseId).copied).toBe(false);

    // The learner can study it: reading the lecture is recorded on the copy only
    expect((await call('post', `/courses/${copyId}/resources/${lecture.id}/attempts`, 'bob', { read: true })).status).toBe(201);
    expect(await Attempt.countDocuments({ course: courseId, user: ids.bob })).toBe(0);
  });

  it('joining twice returns the same copy, also by link and under a race', async () => {
    const again = await call('post', `/catalog/${courseId}/join`, 'bob', JOIN);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ courseId: copyId, existing: true });
    const { shareToken } = (await call('get', `/courses/${courseId}/sharing`, 'alice')).body;
    expect((await call('post', `/shared/${shareToken}/join`, 'bob', JOIN)).body).toEqual({ courseId: copyId, existing: true });

    const [a, b] = await Promise.all([1, 2].map(() => call('post', `/shared/${shareToken}/join`, 'dave', JOIN)));
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.courseId).toBe(b.body.courseId);
    expect(await Course.countDocuments({ owner: ids.dave })).toBe(1);
  });

  it('a copy cannot be shared or published', async () => {
    expect((await publish(copyId, 'public', 'bob')).body.code).toBe('COPY_NOT_SHAREABLE');
    expect((await publish(copyId, 'link', 'bob')).body.code).toBe('COPY_NOT_SHAREABLE');
    expect((await call('get', `/courses/${copyId}/sharing`, 'bob')).body).toEqual({ visibility: 'private', hiddenByAdmin: false, canShare: false });
  });

  it('caps the number of joins per day', async () => {
    const carol = (await User.findOne({ sub: people.carol.sub }).orFail())._id;
    const fakeCopies = Array.from({ length: MAX_JOINS_PER_DAY }, () => ({
      owner: ids.bob,
      profile: new Types.ObjectId(),
      title: 'x',
      language: 'en',
      sourceCourse: new Types.ObjectId(),
    }));
    await Course.insertMany(fakeCopies);
    const other = await seedFixtureCourse(carol);
    await publish(other.id, 'public', 'carol');
    const res = await call('post', `/catalog/${other.id}/join`, 'bob', JOIN);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('JOIN_LIMIT_REACHED');
    await Course.deleteMany({ owner: ids.bob, title: 'x' });
  });

  it('the copy survives the original being unpublished and deleted', async () => {
    await publish(courseId, 'private');
    await deleteCourse(new Types.ObjectId(courseId));
    expect(await Course.exists({ _id: courseId })).toBeNull();
    const res = await call('get', `/courses/${copyId}`, 'bob');
    expect(res.status).toBe(200);
    expect(res.body.modules[0].resources[0].content.references[0].excerpt).toContain('calculator');
    expect(res.body.modules[0].resources[0].done).toBe(true);
  });
});
