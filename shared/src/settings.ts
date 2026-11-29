import { z } from 'zod';

export const LlmStep = z.enum([
  'topics',
  'sourceSearch',
  'diagnostic',
  'syllabus',
  'lecture',
  'tasks',
  'grading',
  'remediation',
  'explain',
  'regenerate',
]);
export type LlmStep = z.infer<typeof LlmStep>;

const probability = z.number().min(0).max(1);
const count = z.number().int().min(0);
const ModelPrice = z.object({ input: z.number().min(0), output: z.number().min(0) });

/** Admin-editable parameters (FR-38). Stored partially; missing keys fall back to these defaults. */
export const Settings = z.object({
  // Model per step. API model ids; the claude CLI accepts the same ids, so one setting serves every provider.
  models: z.record(LlmStep, z.string().min(1)).default({
    ...(Object.fromEntries(LlmStep.options.map((s) => [s, 'claude-sonnet-5-5'])) as Record<LlmStep, string>),
    topics: 'claude-haiku-5-5',
  }),
  // USD per million input / output tokens, for formula 3.9
  prices: z.record(z.string(), ModelPrice).default({
    'claude-haiku-5-5': { input: 0.1, output: 0.5 },
    'claude-sonnet-5-5': { input: 2, output: 10 },
    'claude-opus-5-5': { input: 4, output: 20 },
  }),
  costLimitUsd: z.number().positive().default(4),
  maxAttempts: z.number().int().min(1).default(3),
  maxConcurrentJobs: z.number().int().min(1).default(2),
  // Learner-triggered LLM limits
  maxGradingsPerTask: count.default(5),
  maxRegenerationsPerResource: count.default(3),
  maxExplanationsPerLecture: count.default(3),
  maxRemediationsPerTopic: count.default(2),
  maxCoursesPerUserPerDay: count.default(3),
  // Syllabus regenerations with a comment per course (FR-15)
  maxSyllabusRegenerations: count.default(3),
  // Mastery model (thesis 3.5.1–3.5.3)
  bktTransit: probability.default(0.1),
  bktSlip: probability.default(0.1),
  bktGuess: probability.default(0.1),
  passScore: probability.default(0.6),
  initialMastery: z
    .object({ beginner: probability, intermediate: probability, advanced: probability })
    .default({ beginner: 0.1, intermediate: 0.4, advanced: 0.7 }),
  skipThreshold: probability.default(0.95),
  // Course size (formula 3.6): average hours per module
  moduleHours: z.number().positive().default(3),
  // Retrieval (3.5.5)
  retrievalTopK: z.number().int().min(1).default(5),
  // Calibrated for multilingual-e5-small, whose cosine scores are compressed: unrelated text still scores ~0.73–0.77.
  retrievalMinScore: probability.default(0.78),
  // Notifications
  reminderAfterDays: z.number().int().min(1).default(3),
});
export type Settings = z.infer<typeof Settings>;
