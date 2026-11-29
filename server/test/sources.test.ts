import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BlockList } from 'node:net';
import type { SourcesStateDto } from '@stezhka/shared';
import type { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { Chunk } from '../src/models/chunk';
import { Course } from '../src/models/course';
import { GenerationJob } from '../src/models/generation-job';
import { LearnerProfile } from '../src/models/learner-profile';
import { updateSettings } from '../src/models/settings';
import { SourceDocument } from '../src/models/source-document';
import { User, type UserDoc } from '../src/models/user';
import { resumeJobs } from '../src/modules/jobs/service';
import { type Source, fake } from '../src/modules/llm/service';
import { embedder } from '../src/modules/sources/embed';
import { pageFetch } from '../src/modules/sources/fetch';
import { LIMITS, retrieve, summaries } from '../src/modules/sources/service';
import { chunkText } from '../src/modules/sources/text';
import { bearer } from './auth';
import { makePdf } from './pdf';

// Deterministic stand-in for the model: bag of words hashed into 384 dimensions, unit length.
const embedCalls: string[][] = [];
function fakeEmbed(texts: string[]): number[][] {
  embedCalls.push(texts);
  return texts.map((text) => {
    const v = new Array<number>(384).fill(0);
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) v[createHash('md5').update(word).digest().readUInt32BE(0) % 384] += 1;
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  });
}
embedder.embed = async (texts) => fakeEmbed(texts);

const alice = { sub: 'auth0|alice', email: 'alice@example.com', email_verified: true };
const bob = { sub: 'auth0|bob', email: 'bob@example.com', email_verified: true };
let aliceAuth: string;
let bobAuth: string;
let owner: UserDoc;

const prose = (topic: string, n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${i} about ${topic}: ${topic} needs careful study and ${topic} practice every day.`).join('\n\n');

const pages: Record<string, string> = {
  '/recursion': `<html><head><title>Recursion</title></head><body><article><h1>Recursion</h1>${prose('recursion', 30)
    .split('\n\n')
    .map((p) => `<p>${p}</p>`)
    .join('')}</article></body></html>`,
  '/tiny': '<html><body><p>Too short.</p></body></html>',
};
const server = createServer((req, res) => {
  const page = pages[req.url!];
  if (page) res.writeHead(200, { 'Content-Type': 'text/html' }).end(page);
  else res.writeHead(404).end();
});
let base: string;

/** Script the fake search: what the model answers and which URLs the "web search" returned. */
let searchResults: Source[] = [];
const generateFake = fake.generate.bind(fake);
vi.spyOn(fake, 'generate').mockImplementation(async (req) => ({ ...(await generateFake(req)), sources: searchResults }));

beforeAll(async () => {
  aliceAuth = await bearer(alice);
  bobAuth = await bearer(bob);
  await request(app).get('/api/users/me').set('Authorization', aliceAuth);
  await request(app).get('/api/users/me').set('Authorization', bobAuth);
  owner = await User.findOne({ sub: alice.sub }).orFail();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  pageFetch.allowed = new BlockList();
  pageFetch.allowed.addAddress('127.0.0.1');
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(async () => {
  fake.reset();
  searchResults = [];
  embedCalls.length = 0;
  embedder.embed = async (texts) => fakeEmbed(texts);
  await updateSettings({ maxAttempts: 3, retrievalTopK: 5, retrievalMinScore: 0.3 });
});

async function newCourse() {
  const profile = await LearnerProfile.create({
    user: owner._id, topic: 'Recursion in JavaScript', goal: 'Pass the exam', level: 'beginner', hoursPerWeek: 5, weeks: 4, language: 'en',
  });
  const course = await Course.create({
    owner: owner._id, profile: profile._id, title: 'Recursion', language: 'en', status: 'sources',
    topics: [{ id: 't1', title: 'Base case' }, { id: 't2', title: 'Call stack' }],
  });
  return { id: course.id as string, _id: course._id as Types.ObjectId };
}

const call = (method: 'get' | 'post' | 'patch' | 'delete', url: string, auth = aliceAuth) => request(app)[method](`/api${url}`).set('Authorization', auth);
const state = async (courseId: string) => (await call('get', `/courses/${courseId}/sources`)).body as SourcesStateDto;
const waitJob = (id: string, status = 'done') =>
  vi.waitFor(async () => expect((await GenerationJob.findById(id).orFail()).status).toBe(status), { timeout: 5000, interval: 10 });
const uploadFile = (courseId: string, name: string, body: Buffer | string, auth = aliceAuth) =>
  call('post', `/courses/${courseId}/sources/upload?name=${encodeURIComponent(name)}`, auth)
    .set('Content-Type', 'application/octet-stream')
    .send(Buffer.from(body));
const webSource = (course: Types.ObjectId, path: string) =>
  SourceDocument.create({ course, origin: 'web', title: path, url: `${base}${path}`, summary: 's', status: 'proposed' });

describe('web search job', () => {
  const found = [
    { title: 'MDN: Recursion', url: 'https://developer.mozilla.org/en-US/docs/Glossary/Recursion', summary: 'Definition with examples.' },
    { title: 'JS info: Recursion', url: 'https://javascript.info/recursion', summary: 'Tutorial on recursion and the stack.' },
  ];

  it('proposes the pages it found, with questionnaire and topics passed as data', async () => {
    const { id } = await newCourse();
    searchResults = found.map(({ url, title }) => ({ url, title }));
    fake.script('sourceSearch', { sources: found });
    const res = await call('post', `/courses/${id}/sources/search`);
    expect(res.status).toBe(202);
    expect(res.body.type).toBe('sourceSearch');
    await waitJob(res.body.id);

    const s = await state(id);
    expect(s.sources.map((x) => [x.origin, x.status, x.title, x.url])).toEqual(found.map((f) => ['web', 'proposed', f.title, f.url]));
    expect(s.searchJob?.status).toBe('done');
    expect(s.searchesLeft).toBe(1);
    const [req] = fake.requests;
    expect(req.webSearch).toBe(true);
    expect(req.system).not.toContain('Pass the exam');
    expect(req.prompt).toMatch(/<data-\w+ name="goal">\nPass the exam\n/);
    expect(req.prompt).toContain('- Call stack');
  });

  it('re-asks when URLs are invalid, repeated or were not returned by the search', async () => {
    const { id } = await newCourse();
    searchResults = found.map(({ url, title }) => ({ url, title }));
    fake.script(
      'sourceSearch',
      {
        sources: [
          found[0],
          { ...found[0], url: `${found[0].url}#top` },
          { ...found[1], url: 'javascript:alert(1)' },
          { ...found[1], url: 'https://made-up.example/recursion' },
        ],
      },
      { sources: found },
    );
    const { body: job } = await call('post', `/courses/${id}/sources/search`);
    await waitJob(job.id);
    const retry = fake.requests[1].prompt;
    expect(retry).toContain('sources[1].url "https://developer.mozilla.org/en-US/docs/Glossary/Recursion#top" is listed more than once');
    expect(retry).toContain('sources[2].url "javascript:alert(1)" is not a valid http(s) URL');
    expect(retry).toContain('sources[3].url "https://made-up.example/recursion" is not one of the web search results');
    expect((await state(id)).sources).toHaveLength(2);
  });

  it('allows one re-run that adds only new pages, then refuses', async () => {
    const { id } = await newCourse();
    searchResults = [...found, { url: 'https://example.org/stack' }].map(({ url }) => ({ url }));
    fake.script('sourceSearch', { sources: [found[0]] }, { sources: [found[0], { title: 'Stack', url: 'https://example.org/stack', summary: 's' }] });
    await waitJob((await call('post', `/courses/${id}/sources/search`)).body.id);
    const again = await call('post', `/courses/${id}/sources/search`);
    expect(again.status).toBe(202);
    await waitJob(again.body.id);
    expect((await state(id)).sources.map((s) => s.title)).toEqual(['MDN: Recursion', 'Stack']);
    const third = await call('post', `/courses/${id}/sources/search`);
    expect([third.status, third.body.code]).toEqual([429, 'SEARCH_LIMIT_REACHED']);
    expect((await state(id)).searchesLeft).toBe(0);
  });

  it('ends with no sources when nothing was found, and reports a failed search', async () => {
    const empty = await newCourse();
    fake.script('sourceSearch', { sources: [] });
    await waitJob((await call('post', `/courses/${empty.id}/sources/search`)).body.id);
    expect((await state(empty.id)).sources).toEqual([]);

    const broken = await newCourse();
    fake.script('sourceSearch', { nonsense: true });
    await waitJob((await call('post', `/courses/${broken.id}/sources/search`)).body.id, 'failed');
    const s = await state(broken.id);
    expect(s.searchJob?.status).toBe('failed');
    expect(s.searchesLeft).toBe(1);
  });

  it('refuses to confirm or start another search while one runs', async () => {
    const { id } = await newCourse();
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    fake.script('sourceSearch', async () => {
      await released;
      return { sources: [] };
    });
    const { body: job } = await call('post', `/courses/${id}/sources/search`);
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    expect((await call('post', `/courses/${id}/sources/search`)).body.code).toBe('SEARCH_IN_PROGRESS');
    expect((await call('post', `/courses/${id}/sources/skip`)).body.code).toBe('SEARCH_IN_PROGRESS');
    expect((await call('post', `/courses/${id}/sources/confirm`)).body.code).toBe('SEARCH_IN_PROGRESS');
    expect((await uploadFile(id, 'notes.txt', prose('notes', 5))).status).toBe(201); // uploads do not wait
    release();
    await waitJob(job.id);
  });
});

describe('uploads', () => {
  it('accepts PDF and UTF-8 text files and keeps only their text', async () => {
    const { id } = await newCourse();
    const pdf = await uploadFile(id, 'lecture.pdf', makePdf(Array.from({ length: 8 }, (_, i) => `Line ${i} of the lecture notes about recursion.`)));
    expect(pdf.status).toBe(201);
    expect(pdf.body).toMatchObject({ origin: 'upload', status: 'approved', title: 'lecture.pdf', chunkCount: 0 });
    expect(pdf.body.summary).toMatch(/^Line 0 of the lecture notes about recursion\. Line 1/);
    const md = await uploadFile(id, 'Конспект.md', `# Рекурсія\n\n${prose('рекурсія', 4)}`);
    expect(md.status).toBe(201);
    expect(md.body.title).toBe('Конспект.md');
    const stored = await SourceDocument.findById(md.body.id).select('+text').orFail();
    expect(stored.text).toContain('Paragraph 3 about рекурсія');
  });

  it('refuses unsupported, disguised, empty, scanned and oversized files with clear codes', async () => {
    const { id } = await newCourse();
    const cases: [string, Buffer | string, number, string][] = [
      ['slides.docx', 'PK\u0003\u0004 whatever', 415, 'UNSUPPORTED_FILE_TYPE'],
      ['fake.pdf', prose('fake', 5), 415, 'UNSUPPORTED_FILE_TYPE'],
      ['binary.txt', Buffer.concat([Buffer.from(prose('x', 5)), Buffer.from([0, 1, 2])]), 415, 'UNSUPPORTED_FILE_TYPE'],
      ['latin1.txt', Buffer.from(`${prose('café', 5)}`, 'latin1'), 415, 'UNSUPPORTED_FILE_TYPE'],
      ['short.txt', 'Just a line.', 422, 'FILE_TOO_LITTLE_TEXT'],
      ['scan.pdf', makePdf([]), 422, 'PDF_NO_TEXT'],
      ['broken.pdf', '%PDF-1.7 truncated', 422, 'PDF_UNREADABLE'],
      ['huge.txt', Buffer.alloc(LIMITS.maxFileBytes + 1, 'a'), 413, 'FILE_TOO_LARGE'],
      ['long.txt', 'word '.repeat(LIMITS.maxTextChars / 4), 413, 'FILE_TOO_MUCH_TEXT'],
    ];
    for (const [name, body, status, code] of cases) {
      const res = await uploadFile(id, name, body);
      expect([name, res.status, res.body.code]).toEqual([name, status, code]);
    }
    expect((await call('post', `/courses/${id}/sources/upload`).send('x')).body.code).toBe('VALIDATION_ERROR');
    expect(await SourceDocument.countDocuments({ course: id })).toBe(0);
  });

  it('limits the number of files per course', async () => {
    const { id } = await newCourse();
    const max = LIMITS.maxFiles;
    LIMITS.maxFiles = 2;
    try {
      // A burst of parallel uploads cannot slip past the count check.
      const burst = await Promise.all([1, 2, 3, 4, 5].map((i) => uploadFile(id, `${i}.txt`, prose(`file ${i}`, 4))));
      expect(burst.filter((r) => r.status === 201).length).toBeGreaterThan(0);
      expect(burst.filter((r) => r.status !== 201).every((r) => ['SOURCES_BUSY', 'TOO_MANY_FILES'].includes(r.body.code))).toBe(true);
      while ((await SourceDocument.countDocuments({ course: id })) < 2) await uploadFile(id, 'next.txt', prose('next', 4));
      const extra = await uploadFile(id, 'more.txt', prose('more', 4));
      expect([extra.status, extra.body.code]).toEqual([409, 'TOO_MANY_FILES']);
      expect(await SourceDocument.countDocuments({ course: id })).toBe(2);
    } finally {
      LIMITS.maxFiles = max;
    }
  });
});

describe('approval and indexing', () => {
  it('rejects and restores found pages, deletes uploads, and validates who may do what', async () => {
    const { id, _id } = await newCourse();
    const page = await webSource(_id, '/recursion');
    const file = (await uploadFile(id, 'a.txt', prose('a', 4))).body;
    expect((await call('patch', `/courses/${id}/sources/${page.id}`).send({ status: 'rejected' })).body.status).toBe('rejected');
    expect((await call('patch', `/courses/${id}/sources/${page.id}`).send({ status: 'proposed' })).body.status).toBe('proposed');
    expect((await call('patch', `/courses/${id}/sources/${page.id}`).send({ status: 'indexed' })).status).toBe(400);
    expect((await call('patch', `/courses/${id}/sources/${file.id}`).send({ status: 'rejected' })).body.code).toBe('NOT_A_WEB_SOURCE');
    expect((await call('delete', `/courses/${id}/sources/${page.id}`)).body.code).toBe('NOT_AN_UPLOAD');
    expect((await call('delete', `/courses/${id}/sources/${file.id}`)).status).toBe(204);
    expect((await call('delete', `/courses/${id}/sources/${file.id}`)).body.code).toBe('SOURCE_NOT_FOUND');
  });

  it('indexes approved sources, drops pages without usable text and moves the course on', async () => {
    const { id, _id } = await newCourse();
    const good = await webSource(_id, '/recursion');
    const tiny = await webSource(_id, '/tiny');
    const missing = await webSource(_id, '/missing');
    const rejected = await webSource(_id, '/recursion?rejected');
    await call('patch', `/courses/${id}/sources/${rejected.id}`).send({ status: 'rejected' });
    const text = prose('stack frames', 12);
    const file = (await uploadFile(id, 'notes.md', text)).body;

    const res = await call('post', `/courses/${id}/sources/confirm`);
    expect(res.status).toBe(202);
    expect(res.body.type).toBe('indexing');
    await waitJob(res.body.id);

    const s = await state(id);
    const byId = new Map(s.sources.map((x) => [x.id, x]));
    expect(byId.get(good.id)).toMatchObject({ status: 'indexed' });
    expect(byId.get(good.id)!.chunkCount).toBeGreaterThan(1);
    expect(byId.get(tiny.id)).toMatchObject({ status: 'failed', error: 'TOO_LITTLE_TEXT', chunkCount: 0 });
    expect(byId.get(missing.id)).toMatchObject({ status: 'failed', error: 'HTTP_ERROR' });
    expect(byId.get(rejected.id)).toMatchObject({ status: 'rejected', chunkCount: 0 });
    expect(byId.get(file.id)).toMatchObject({ status: 'indexed', chunkCount: chunkText(text).length });
    for (const source of s.sources) expect(await Chunk.countDocuments({ source: source.id })).toBe(source.chunkCount);
    const chunk = await Chunk.findOne({ source: good.id }).orFail();
    expect(chunk.embedding).toHaveLength(384);
    expect(Math.hypot(...chunk.embedding!)).toBeCloseTo(1);
    expect((await SourceDocument.findById(file.id).select('+text').orFail()).text).toBeUndefined();
    expect(s.indexJob).toMatchObject({ status: 'done', progress: { done: 4, total: 4 } });

    const course = await Course.findById(id).orFail();
    expect([course.status, course.grounded]).toEqual(['diagnostic', true]);
    expect((await call('post', `/courses/${id}/sources/search`)).body.code).toBe('COURSE_NOT_IN_SOURCES');
    expect((await uploadFile(id, 'late.txt', prose('late', 4))).body.code).toBe('COURSE_NOT_IN_SOURCES');
  });

  it('refuses to confirm an empty set; going on without sources leaves the course ungrounded', async () => {
    const { id, _id } = await newCourse();
    const page = await webSource(_id, '/recursion');
    await call('patch', `/courses/${id}/sources/${page.id}`).send({ status: 'rejected' });
    expect((await call('post', `/courses/${id}/sources/confirm`)).body.code).toBe('NO_SOURCES_SELECTED');
    expect((await call('post', `/courses/${id}/sources/skip`)).status).toBe(204);
    const course = await Course.findById(id).orFail();
    expect([course.status, course.grounded]).toEqual(['diagnostic', false]);
    expect((await call('post', `/courses/${id}/sources/confirm`)).body.code).toBe('COURSE_NOT_IN_SOURCES');
    expect((await call('post', `/courses/${id}/sources/skip`)).body.code).toBe('COURSE_NOT_IN_SOURCES');
  });

  it('is locked once confirmed; a failed indexing job is retried through the jobs API', async () => {
    const { id } = await newCourse();
    await uploadFile(id, 'a.txt', prose('a', 4));
    embedder.embed = async () => {
      throw new Error('model download failed');
    };
    const { body: job } = await call('post', `/courses/${id}/sources/confirm`);
    await waitJob(job.id, 'failed');
    expect((await call('post', `/courses/${id}/sources/confirm`)).body.code).toBe('SOURCES_CONFIRMED');
    expect((await Course.findById(id).orFail()).status).toBe('sources');
    embedder.embed = async (texts) => fakeEmbed(texts);
    expect((await call('post', `/jobs/${job.id}/retry`)).status).toBe(200);
    await waitJob(job.id);
    expect((await Course.findById(id).orFail()).status).toBe('diagnostic');
  });

  it('resumes after a crash mid-indexing without duplicating chunks or re-embedding finished sources', async () => {
    const { id } = await newCourse();
    const texts = [prose('alpha', 250), prose('beta', 250)];
    const ids: string[] = [];
    for (const [i, text] of texts.entries()) ids.push((await uploadFile(id, `${i}.txt`, text)).body.id);
    const counts = texts.map((t) => chunkText(t).length);
    expect(Math.min(...counts)).toBeGreaterThan(16); // more than one embedding batch per source

    // The process "dies" in the second batch of the second source, after its first batch was stored.
    let calls = 0;
    const firstSourceBatches = Math.ceil(counts[0] / 16);
    embedder.embed = async (batch) => {
      if (++calls === firstSourceBatches + 2) throw new Error('crash');
      return fakeEmbed(batch);
    };
    const { body: job } = await call('post', `/courses/${id}/sources/confirm`);
    await waitJob(job.id, 'failed');
    expect(await Chunk.countDocuments({ source: ids[0] })).toBe(counts[0]);
    expect(await Chunk.countDocuments({ source: ids[1] })).toBe(16);

    // A crash leaves the job `running`; the next boot resumes it.
    await GenerationJob.updateOne({ _id: job.id }, { status: 'running' });
    embedCalls.length = 0;
    embedder.embed = async (batch) => fakeEmbed(batch);
    await resumeJobs();
    await waitJob(job.id);
    expect(embedCalls.flat().every((t) => t.includes('beta'))).toBe(true);
    for (const [i, sourceId] of ids.entries()) {
      const orders = (await Chunk.find({ source: sourceId }, { order: 1 })).map((c) => c.order).sort((a, b) => a - b);
      expect(orders).toEqual(Array.from({ length: counts[i] }, (_, n) => n));
    }
  });
});

describe('retrieval', () => {
  let courseId: string;
  beforeAll(async () => {
    const { id, _id } = await newCourse();
    courseId = id;
    const src = await SourceDocument.create({ course: _id, origin: 'web', title: 'Mixed', url: 'https://example.org/m', summary: 'About things', status: 'indexed', chunkCount: 4 });
    await SourceDocument.create({ course: _id, origin: 'web', title: 'Rejected', url: 'https://example.org/r', summary: 'x', status: 'rejected' });
    const texts = [
      'recursion base case recursion stack',
      'recursion loops iteration',
      'cooking soup with beetroot',
      'базовий випадок рекурсії',
    ];
    const vectors = fakeEmbed(texts);
    await Chunk.insertMany(texts.map((text, order) => ({ course: _id, source: src._id, order, text, embedding: vectors[order] })));
    await Chunk.create({ course: _id, source: src._id, order: 9, text: 'recursion recursion without an embedding' });
  });

  it('ranks chunks by cosine similarity and keeps those above the minimum score', async () => {
    const top = await retrieve(courseId, 'recursion base case');
    expect(top.map((r) => r.text)).toEqual(['recursion base case recursion stack', 'recursion loops iteration']);
    expect(top[0]).toMatchObject({ sourceTitle: 'Mixed', url: 'https://example.org/m' });
    expect(top[0].score).toBeGreaterThan(top[1].score);
    expect(top[1].score).toBeGreaterThanOrEqual(0.3);
    expect((await retrieve(courseId, 'базовий випадок рекурсії'))[0].text).toBe('базовий випадок рекурсії');
    expect(await retrieve(courseId, 'recursion base case', 1)).toHaveLength(1);
    await updateSettings({ retrievalMinScore: 0.95 });
    expect(await retrieve(courseId, 'recursion base case')).toEqual([]);
  });

  it('returns nothing for a course without sources, and summaries of indexed sources only', async () => {
    const { id } = await newCourse();
    expect(await retrieve(id, 'anything')).toEqual([]);
    expect(await summaries(courseId)).toEqual([expect.objectContaining({ title: 'Mixed', summary: 'About things', url: 'https://example.org/m' })]);
  });
});

describe('ownership', () => {
  it("answers 404 on every route of another learner's course", async () => {
    const { id, _id } = await newCourse();
    const page = await webSource(_id, '/recursion');
    const routes: [Parameters<typeof call>[0], string][] = [
      ['get', `/courses/${id}/sources`],
      ['post', `/courses/${id}/sources/search`],
      ['post', `/courses/${id}/sources/upload?name=a.txt`],
      ['patch', `/courses/${id}/sources/${page.id}`],
      ['delete', `/courses/${id}/sources/${page.id}`],
      ['post', `/courses/${id}/sources/confirm`],
      ['post', `/courses/${id}/sources/skip`],
    ];
    for (const [method, url] of routes) {
      const res = await call(method, url, bobAuth).send({ status: 'rejected' });
      expect([method, url, res.status, res.body.code]).toEqual([method, url, 404, 'COURSE_NOT_FOUND']);
    }
    expect((await request(app).get(`/api/courses/${id}/sources`)).status).toBe(401);
    expect((await state(id)).sources[0].status).toBe('proposed');
    expect(await GenerationJob.countDocuments({ course: id })).toBe(0);
  });
});
