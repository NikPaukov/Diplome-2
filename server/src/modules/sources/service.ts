import { extname } from 'node:path';
import type { SourceDto, SourcesStateDto } from '@stezhka/shared';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../lib/http';
import { Chunk } from '../../models/chunk';
import { Course, type CourseDoc } from '../../models/course';
import { GenerationJob } from '../../models/generation-job';
import { LearnerProfile } from '../../models/learner-profile';
import { getSettings } from '../../models/settings';
import { SourceDocument } from '../../models/source-document';
import { enqueue, register, toJobDto } from '../jobs/service';
import { type Source, generate } from '../llm/service';
import { embedder } from './embed';
import { pageText } from './fetch';
import { SourceError, chunkText, normalizeText, pdfText } from './text';

// Contract used by the generation features.
export type RetrievedChunk = { chunkId: string; sourceId: string; sourceTitle: string; url?: string; text: string; score: number };
export type SourceSummary = { sourceId: string; title: string; url?: string; summary: string };

export const LIMITS = {
  maxFileBytes: 20 * 2 ** 20,
  maxFiles: 10,
  maxTextChars: 1_000_000, // ≈ 500 pages of 2000 characters (NFR-4)
};
const MIN_TEXT_CHARS = 200; // less than this is not worth a source (UC-3 alt. 5a)
const MAX_SEARCHES = 2; // the automatic search plus one re-run by the learner
const EMBED_BATCH = 16;

/** Top-k chunks of the course's indexed sources by cosine similarity, above settings.retrievalMinScore. Empty when the course has no sources. */
export async function retrieve(courseId: string, query: string, k?: number): Promise<RetrievedChunk[]> {
  const settings = await getSettings();
  const chunks = await Chunk.find({ course: courseId, embedding: { $exists: true } }, { source: 1, text: 1, embedding: 1 }).lean();
  if (!chunks.length) return [];
  const [q] = await embedder.embed([query], 'query');
  // Unit vectors: cosine similarity (formula 3.8) is the dot product. Brute force is enough for one course (3.3.5).
  const top = chunks
    .map((c) => ({ c, score: dot(q, c.embedding!) }))
    .filter((r) => r.score >= settings.retrievalMinScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k ?? settings.retrievalTopK);
  const sources = new Map(
    (await SourceDocument.find({ _id: { $in: top.map((r) => r.c.source) } }, { title: 1, url: 1 }).lean()).map((s) => [String(s._id), s]),
  );
  return top.map(({ c, score }) => {
    const source = sources.get(String(c.source));
    return { chunkId: String(c._id), sourceId: String(c.source), sourceTitle: source?.title ?? '', url: source?.url ?? undefined, text: c.text, score };
  });
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/** Short descriptions of the course's indexed sources, for the syllabus prompt. */
export async function summaries(courseId: string): Promise<SourceSummary[]> {
  const sources = await SourceDocument.find({ course: courseId, status: 'indexed' }).sort({ createdAt: 1 }).lean();
  return sources.map((s) => ({ sourceId: String(s._id), title: s.title, url: s.url ?? undefined, summary: s.summary ?? '' }));
}

type SourceDoc = InstanceType<typeof SourceDocument>;

export function toSourceDto(s: SourceDoc): SourceDto {
  return {
    id: s.id,
    origin: s.origin,
    title: s.title,
    url: s.url ?? undefined,
    summary: s.summary ?? undefined,
    status: s.status,
    chunkCount: s.chunkCount,
    error: s.error ?? undefined,
  };
}

export async function getState(course: CourseDoc): Promise<SourcesStateDto> {
  const [sources, searches, index] = await Promise.all([
    SourceDocument.find({ course: course._id }).sort({ createdAt: 1 }),
    GenerationJob.find({ course: course._id, type: 'sourceSearch' }).sort({ createdAt: -1 }),
    GenerationJob.findOne({ course: course._id, type: 'indexing' }).sort({ createdAt: -1 }),
  ]);
  return {
    sources: sources.map(toSourceDto),
    searchJob: searches[0] && toJobDto(searches[0]),
    indexJob: index ? toJobDto(index) : undefined,
    searchesLeft: Math.max(0, MAX_SEARCHES - searches.length),
    limits: { maxFileBytes: LIMITS.maxFileBytes, maxFiles: LIMITS.maxFiles },
  };
}

// ponytail: per-course lock in this process, like the job queue; check-then-act below needs a DB lock if the server is scaled out.
const busy = new Set<string>();
async function exclusive<T>(course: CourseDoc, fn: () => Promise<T>): Promise<T> {
  if (busy.has(course.id)) throw new AppError(409, 'SOURCES_BUSY', 'Another change to the sources is in progress');
  busy.add(course.id);
  try {
    if (course.status !== 'sources') throw new AppError(409, 'COURSE_NOT_IN_SOURCES', 'The sources of this course are already settled');
    if (await GenerationJob.exists({ course: course._id, type: 'indexing' })) {
      throw new AppError(409, 'SOURCES_CONFIRMED', 'The sources have already been confirmed');
    }
    return await fn();
  } finally {
    busy.delete(course.id);
  }
}

async function assertNoSearch(course: CourseDoc) {
  if (await GenerationJob.exists({ course: course._id, type: 'sourceSearch', status: { $in: ['queued', 'running'] } })) {
    throw new AppError(409, 'SEARCH_IN_PROGRESS', 'The source search is still running');
  }
}

/** Starts the web search (FR-6): once automatically, once more on the learner's request. */
export function startSearch(course: CourseDoc, userId: Types.ObjectId) {
  return exclusive(course, async () => {
    await assertNoSearch(course);
    if ((await GenerationJob.countDocuments({ course: course._id, type: 'sourceSearch' })) >= MAX_SEARCHES) {
      throw new AppError(429, 'SEARCH_LIMIT_REACHED', 'The source search cannot be repeated again');
    }
    return enqueue('sourceSearch', { courseId: course._id, userId });
  });
}

/** Adds the learner's own file (FR-5). Only the extracted text is kept, until it is indexed. */
export function upload(course: CourseDoc, name: string, body: Buffer) {
  return exclusive(course, async () => {
    if ((await SourceDocument.countDocuments({ course: course._id, origin: 'upload' })) >= LIMITS.maxFiles) {
      throw new AppError(409, 'TOO_MANY_FILES', `At most ${LIMITS.maxFiles} files per course`);
    }
    const text = await fileText(name, body);
    const summary = text.length > 300 ? `${text.slice(0, 300).replace(/\s+\S*$/, '')}…` : text;
    const source = await SourceDocument.create({
      course: course._id,
      origin: 'upload',
      title: name,
      summary: summary.replace(/\s+/g, ' '),
      status: 'approved',
      text,
    });
    return source;
  });
}

async function fileText(name: string, body: Buffer): Promise<string> {
  const ext = extname(name).toLowerCase();
  let text: string;
  if (ext === '.pdf' && body.subarray(0, 5).toString('latin1') === '%PDF-') {
    try {
      text = await pdfText(body);
    } catch (err) {
      if (err instanceof SourceError) throw new AppError(422, err.code, err.message);
      throw err;
    }
  } else if ((ext === '.txt' || ext === '.md') && !body.includes(0)) {
    try {
      text = normalizeText(new TextDecoder('utf-8', { fatal: true }).decode(body));
    } catch {
      throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Text files must be UTF-8');
    }
  } else {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, .txt and .md files are accepted');
  }
  if (text.length < MIN_TEXT_CHARS) throw new AppError(422, 'FILE_TOO_LITTLE_TEXT', 'The file contains too little text');
  if (text.length > LIMITS.maxTextChars) throw new AppError(413, 'FILE_TOO_MUCH_TEXT', `At most ${LIMITS.maxTextChars} characters of text`);
  return text;
}

async function findSource(course: CourseDoc, sourceId: string) {
  const source = /^[0-9a-f]{24}$/i.test(sourceId) ? await SourceDocument.findOne({ _id: sourceId, course: course._id }) : null;
  if (!source) throw new AppError(404, 'SOURCE_NOT_FOUND', 'Source not found');
  return source;
}

/** Rejects (`rejected`) or restores (`proposed`) a source found by the search (FR-7). */
export function setStatus(course: CourseDoc, sourceId: string, status: 'proposed' | 'rejected') {
  return exclusive(course, async () => {
    const source = await findSource(course, sourceId);
    if (source.origin !== 'web') throw new AppError(409, 'NOT_A_WEB_SOURCE', 'Uploaded files are deleted, not rejected');
    source.status = status;
    return source.save();
  });
}

export function removeUpload(course: CourseDoc, sourceId: string) {
  return exclusive(course, async () => {
    const source = await findSource(course, sourceId);
    if (source.origin !== 'upload') throw new AppError(409, 'NOT_AN_UPLOAD', 'Found sources are rejected, not deleted');
    await source.deleteOne();
  });
}

/** The learner approves the set (FR-7): proposed web sources and uploads are indexed by a job. */
export function confirm(course: CourseDoc, userId: Types.ObjectId) {
  return exclusive(course, async () => {
    await assertNoSearch(course);
    const chosen = { course: course._id, status: { $in: ['proposed', 'approved'] as ('proposed' | 'approved')[] } };
    if (!(await SourceDocument.exists(chosen))) throw new AppError(409, 'NO_SOURCES_SELECTED', 'No sources are selected');
    await SourceDocument.updateMany(chosen, { status: 'approved' });
    return enqueue('indexing', { courseId: course._id, userId });
  });
}

/** The learner goes on without sources (FR-10): the course will be generated ungrounded. */
export function skip(course: CourseDoc) {
  return exclusive(course, async () => {
    await assertNoSearch(course);
    await Course.updateOne({ _id: course._id, status: 'sources' }, { status: 'diagnostic', grounded: false });
  });
}

const SearchResult = z.object({
  sources: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        url: z.string().trim().min(1).max(2000),
        summary: z.string().trim().min(1).max(1000),
      }),
    )
    .max(10),
});
type SearchResult = z.infer<typeof SearchResult>;

const SEARCH_SYSTEM = `You find learning materials on the web for a personalised course. The data blocks describe the course: its topic, the learner's goal and level, the course language and its subtopics.
Use web search to find 5 to 8 freely accessible web pages that together cover the subtopics at the learner's level: official documentation, tutorials, textbook chapters, encyclopaedia or university pages. Prefer pages in the course language when good ones exist, otherwise English.
Avoid videos, paywalled or login-only pages, forums, social media, and search or listing pages. Every URL must be copied exactly from the web search results you were shown, and each page must appear once.
For each page give its title and a summary of one or two sentences, written in the course language, saying what it covers and why it suits this learner. If nothing suitable is found, return an empty list.`;

const LANGUAGE_NAMES = { uk: 'Ukrainian', en: 'English' } as const;

/** Same page regardless of fragment and trailing slash. */
function urlKey(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    u.hash = '';
    return u.href.replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

/** Table 3.10: URLs are valid http(s), not repeated, and come from the search that actually ran. */
export function validateSearch(value: SearchResult, { sources }: { sources: Source[] }): string[] {
  const returned = new Set(sources.map((s) => urlKey(s.url)));
  const seen = new Set<string>();
  return value.sources.flatMap((s, i) => {
    const key = urlKey(s.url);
    if (!key) return [`sources[${i}].url "${s.url}" is not a valid http(s) URL`];
    if (seen.has(key)) return [`sources[${i}].url "${s.url}" is listed more than once`];
    seen.add(key);
    return returned.has(key) ? [] : [`sources[${i}].url "${s.url}" is not one of the web search results; use only URLs the search returned`];
  });
}

register('sourceSearch', async (job, ctx) => {
  const course = await Course.findById(job.course).orFail();
  const profile = await LearnerProfile.findById(course.profile).orFail();
  const found = await ctx.step('search', () =>
    generate({
      step: 'sourceSearch',
      webSearch: true,
      schema: SearchResult,
      system: SEARCH_SYSTEM,
      data: {
        topic: profile.topic,
        goal: profile.goal,
        level: profile.level,
        language: LANGUAGE_NAMES[course.language],
        subtopics: course.topics.map((t) => `- ${t.title}`).join('\n'),
      },
      validate: validateSearch,
      ctx: ctx.llm,
    }),
  );
  await ctx.step('store', async () => {
    // A re-run (or a resumed job) adds only pages the course does not have yet.
    const known = new Set((await SourceDocument.find({ course: course._id, origin: 'web' }, { url: 1 })).map((s) => urlKey(s.url ?? '')));
    const fresh = found.sources.filter((s) => !known.has(urlKey(s.url)));
    await SourceDocument.insertMany(fresh.map((s) => ({ course: course._id, origin: 'web', status: 'proposed', ...s })));
    return fresh.length;
  });
});

register('indexing', async (job, ctx) => {
  const ids: string[] = await ctx.step('list', async () =>
    (await SourceDocument.find({ course: job.course, status: 'approved' }, { _id: 1 }).sort({ createdAt: 1 })).map((s) => s.id),
  );
  for (const [i, id] of ids.entries()) {
    const source = await SourceDocument.findById(id, { title: 1 });
    await ctx.progress(i, ids.length, source?.title);
    await ctx.step(`source:${id}`, () => indexSource(id));
  }
  await ctx.progress(ids.length, ids.length);
  await ctx.step('finish', async () => {
    const grounded = !!(await SourceDocument.exists({ course: job.course, status: 'indexed' }));
    await Course.updateOne({ _id: job.course, status: 'sources' }, { status: 'diagnostic', grounded });
    return grounded;
  });
});

/** Text → chunks → embeddings (FR-8). A source without usable text is marked failed and left out (UC-3 alt. 5a). */
async function indexSource(id: string): Promise<number> {
  const source = await SourceDocument.findById(id).select('+text');
  if (!source) return 0; // deleted with its course
  let text: string;
  try {
    text = source.origin === 'upload' ? (source.text ?? '') : (await pageText(source.url ?? '')).slice(0, LIMITS.maxTextChars);
    if (text.length < MIN_TEXT_CHARS) throw new SourceError('TOO_LITTLE_TEXT');
  } catch (err) {
    if (!(err instanceof SourceError)) throw err;
    await SourceDocument.updateOne({ _id: id }, { status: 'failed', error: err.code });
    return 0;
  }
  const pieces = chunkText(text);
  // An attempt interrupted halfway left some chunks behind; start this source over.
  await Chunk.deleteMany({ source: id });
  for (let i = 0; i < pieces.length; i += EMBED_BATCH) {
    const batch = pieces.slice(i, i + EMBED_BATCH);
    const vectors = await embedder.embed(batch, 'passage');
    await Chunk.insertMany(batch.map((t, j) => ({ course: source.course, source: id, order: i + j, text: t, embedding: vectors[j] })));
  }
  await SourceDocument.updateOne({ _id: id }, { status: 'indexed', chunkCount: pieces.length, $unset: { text: 1, error: 1 } });
  return pieces.length;
}
