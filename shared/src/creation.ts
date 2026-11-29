import { z } from 'zod';
import { Language, Level, Objective, Topic } from './content';
import { CourseStatus, JobDto, TargetMastery } from './dto';

/** Learner questionnaire (FR-3); the same schema validates the request and the form. */
export const Questionnaire = z.object({
  topic: z.string().trim().min(3).max(200),
  goal: z.string().trim().min(3).max(1000),
  level: Level,
  hoursPerWeek: z.number().int().min(1).max(80),
  weeks: z.number().int().min(1).max(52),
  targetMastery: TargetMastery,
  language: Language,
});
export type Questionnaire = z.infer<typeof Questionnaire>;

/**
 * Questionnaire edit (FR-4). `topic`, `level` and `language` shape the sub-topics and the diagnostic, so they change
 * only while the course is a draft; the rest steers the syllabus and can change until it is approved.
 */
export const QuestionnairePatch = Questionnaire.partial().strict();
export type QuestionnairePatch = z.infer<typeof QuestionnairePatch>;
export const DRAFT_ONLY_FIELDS = ['topic', 'level', 'language'] as const;

/** Diagnostic question as the learner sees it: no correct option. */
export const DiagnosticQuestionDto = z.object({
  id: z.string(),
  topic: z.string(),
  question: z.string(),
  options: z.array(z.string()),
});
export type DiagnosticQuestionDto = z.infer<typeof DiagnosticQuestionDto>;

/** Option index per question id; a missing or null answer means "I don't know" and counts as incorrect. */
export const DiagnosticAnswersBody = z.object({
  answers: z.record(z.string(), z.number().int().min(0).nullable()),
});
export type DiagnosticAnswersBody = z.infer<typeof DiagnosticAnswersBody>;

export const SyllabusModule = z.object({
  id: z.string(),
  title: z.string(),
  hours: z.number(),
  objectives: z.array(Objective),
});
export type SyllabusModule = z.infer<typeof SyllabusModule>;

/** Proposed syllabus (formulas 3.6, 3.7); `fits` is false when N_topic > N_time. */
export const SyllabusDto = z.object({
  nTime: z.number(),
  nTopic: z.number(),
  n: z.number(),
  fits: z.boolean(),
  modules: z.array(SyllabusModule),
  dropped: z.array(z.object({ topic: z.string(), reason: z.string() })),
  regenerationsLeft: z.number(),
});
export type SyllabusDto = z.infer<typeof SyllabusDto>;

/** Learner edit of the syllabus: array order is the new order, a missing module is removed; only texts change. */
export const SyllabusEditBody = z.object({
  modules: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().trim().min(1).max(200),
        objectives: z.array(z.object({ id: z.string(), text: z.string().trim().min(1).max(500) })),
      }),
    )
    .min(1),
});
export type SyllabusEditBody = z.infer<typeof SyllabusEditBody>;

export const RegenerateSyllabusBody = z.object({ comment: z.string().trim().max(1000).optional() }).strict();
export type RegenerateSyllabusBody = z.infer<typeof RegenerateSyllabusBody>;

/** Everything the creation wizard renders for the current course status. */
export const CreationDto = z.object({
  course: z.object({
    id: z.string(),
    title: z.string(),
    status: CourseStatus,
    language: Language,
    topics: z.array(Topic),
    targetMastery: z.number(),
    grounded: z.boolean(),
  }),
  questionnaire: Questionnaire,
  /** Latest job of the current step (topics in `draft`, diagnostic, syllabus); null when there is none. */
  job: JobDto.nullable(),
  /** Questions without answers; null until generated. */
  diagnostic: z.array(DiagnosticQuestionDto).nullable(),
  mastery: z.array(z.object({ topic: z.string(), probability: z.number() })),
  syllabus: SyllabusDto.nullable(),
});
export type CreationDto = z.infer<typeof CreationDto>;
