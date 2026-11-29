import { z } from 'zod';
import type { Language } from './content';
import { type JobDto, JobStatus, PageQuery, type Visibility } from './dto';
import { LlmStep, type Settings } from './settings';

export const LlmOutcome = z.enum(['ok', 'schemaError', 'validationError', 'providerError']);
export type LlmOutcome = z.infer<typeof LlmOutcome>;

/** Statistics period: [from, to). Defaults to the 30 days before now. */
export const StatsQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

/** Aggregates over LlmCall rows (FR-36, FR-37). */
export type CallMetrics = {
  calls: number;
  /** Gateway requests: calls with attempt 1 (each request makes 1..maxAttempts calls). */
  requests: number;
  /** Calls with outcome ok; a request stops at its first ok, so this is also the number of valid requests. */
  ok: number;
  /** ok / requests: share of requests answered in the required structure after retries (NFR-6). */
  validShare: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  avgMs: number;
  p95Ms: number;
};
export type CourseCostDto = {
  courseId: string;
  /** Absent when the course has been deleted (its calls are kept). */
  title?: string;
  ownerEmail?: string;
  calls: number;
  cost: number;
  /** Cost of the content steps (lecture, tasks). */
  contentCost: number;
  /** Main modules the course has now; 0 when deleted or not generated. */
  modules: number;
};
export type StatsDto = {
  from: string;
  to: string;
  totals: CallMetrics;
  /** UTC days that have calls. */
  daily: (CallMetrics & { day: string })[];
  byStep: (CallMetrics & { step: LlmStep })[];
  byModel: (CallMetrics & { model: string })[];
  byOutcome: { outcome: LlmOutcome; calls: number; share: number }[];
  courses: {
    /** Courses with at least one content call (lecture or tasks) in the period. */
    generated: number;
    /** Mean of all-step cost over generated courses. */
    avgCost: number;
    /** Sum of content cost / sum of main modules over generated courses that still have modules. */
    avgContentCostPerModule: number;
    /** The most expensive courses of the period, any step. */
    top: CourseCostDto[];
  };
};

export const CallsQuery = PageQuery.extend({
  step: LlmStep.optional(),
  model: z.string().max(200).optional(),
  outcome: LlmOutcome.optional(),
  courseId: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
  jobId: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type CallsQuery = z.infer<typeof CallsQuery>;

/** One LlmCall row; prompts and answers are never stored, so none appear here. */
export type LlmCallDto = {
  id: string;
  createdAt: string;
  step: LlmStep;
  provider: string;
  model: string;
  attempt: number;
  outcome: LlmOutcome;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  cost: number;
  costSource: 'provider' | 'formula';
  error?: string;
  courseId?: string;
  jobId?: string;
  userEmail?: string;
};

export const JobsQuery = PageQuery.extend({ status: JobStatus.optional(), type: z.string().max(50).optional() });
export type AdminJobDto = JobDto & { userEmail?: string; courseTitle?: string };

export const AdminCoursesQuery = PageQuery.extend({
  q: z.string().trim().max(200).optional(),
  hidden: z.enum(['true', 'false']).optional(),
});
export const HideCourseBody = z.object({ hidden: z.boolean() }).strict();
export type AdminCourseDto = {
  id: string;
  title: string;
  language: Language;
  visibility: Visibility;
  hiddenByAdmin: boolean;
  ownerEmail?: string;
  createdAt: string;
};

export type AdminSettingsDto = {
  settings: Settings;
  lastChange?: { email: string; at: string; keys: string[] };
};
