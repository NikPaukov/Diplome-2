import { z } from 'zod';
import {
  CodeFields,
  ObjectIdString,
  Language,
  LectureContent,
  McqFields,
  Objective,
  OpenContent,
  PracticeContent,
  Topic,
} from './content';

/** Body of every non-2xx API response; `code` is stable and translated by the UI. */
export const ApiError = z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() });
export type ApiError = z.infer<typeof ApiError>;

export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof PageQuery>;
export type Page<T> = { items: T[]; total: number; page: number; limit: number };

export const Role = z.enum(['learner', 'admin']);
export type Role = z.infer<typeof Role>;

export const UserDto = z.object({
  id: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  name: z.string(),
  picture: z.string().optional(),
  role: Role,
  language: Language,
  emailNotifications: z.boolean(),
});
export type UserDto = z.infer<typeof UserDto>;

export const UpdateMeBody = z
  .object({ name: z.string().trim().min(1).max(100), language: Language, emailNotifications: z.boolean() })
  .partial()
  .strict();
export type UpdateMeBody = z.infer<typeof UpdateMeBody>;

export const CourseStatus = z.enum(['draft', 'sources', 'diagnostic', 'syllabus', 'approved', 'generating', 'ready', 'failed']);
export type CourseStatus = z.infer<typeof CourseStatus>;

export const Visibility = z.enum(['private', 'link', 'public']);
export type Visibility = z.infer<typeof Visibility>;

/** Fraction of P(L) the learner aims for (questionnaire shows it as 50–95 %). */
export const TargetMastery = z.number().min(0.5).max(0.95);
export const DEFAULT_TARGET_MASTERY = 0.8;

export const ModuleKind = z.enum(['main', 'remediation']);
export type ModuleKind = z.infer<typeof ModuleKind>;

export const ModuleStatus = z.enum(['locked', 'open', 'completed', 'skipped']);
export type ModuleStatus = z.infer<typeof ModuleStatus>;

export const AttemptStatus = z.enum(['pending', 'graded']);
export type AttemptStatus = z.infer<typeof AttemptStatus>;

/** Model grading of an open / practice answer (FR-25): points per rubric criterion, in rubric order. */
export const GradingFeedback = z.object({
  points: z.array(z.number()),
  comment: z.string(),
  mistakes: z.array(z.string()),
});
export type GradingFeedback = z.infer<typeof GradingFeedback>;

/** Result of a code submission as reported by the in-browser runner (FR-26). */
export const CodeFeedback = z.object({
  passed: z.number(),
  total: z.number(),
  tests: z.array(z.object({ name: z.string(), hidden: z.boolean(), passed: z.boolean() })),
});
export type CodeFeedback = z.infer<typeof CodeFeedback>;

/** One attempt at a resource. A lecture's only "attempt" is `{ read: true }`, graded at once with score 1. */
export const AttemptDto = z.object({
  id: z.string(),
  resourceId: z.string(),
  status: AttemptStatus,
  score: z.number().optional(),
  answer: z.object({
    read: z.literal(true).optional(),
    selected: z.array(z.number()).optional(),
    text: z.string().optional(),
    code: z.string().optional(),
  }),
  feedback: z.union([GradingFeedback, CodeFeedback]).optional(),
  createdAt: z.string(),
});
export type AttemptDto = z.infer<typeof AttemptDto>;

// Attempt request bodies; the resource type decides which one applies.
export const ReadBody = z.object({ read: z.literal(true) }).strict();
export const McqAnswerBody = z.object({ selected: z.array(z.number().int().nonnegative()).min(1).max(50) }).strict();
export const TextAnswerBody = z.object({ text: z.string().trim().min(1).max(10_000) }).strict();
export const CodeAnswerBody = z
  .object({
    code: z.string().max(50_000),
    score: z.number().min(0).max(1),
    passed: z.number().int().nonnegative(),
    total: z.number().int().positive(),
    // In task order; shorter than `total` when the run was killed (the rest count as failed).
    tests: z.array(z.object({ name: z.string(), passed: z.boolean() }).strict()).max(200),
  })
  .strict();
export type CodeAnswerBody = z.infer<typeof CodeAnswerBody>;

/** Source behind a lecture's `[n]` marker; only `n` when the cited text is not available (e.g. a copied course). */
export const ReferenceDto = z.object({ n: z.number(), title: z.string().optional(), url: z.string().optional(), excerpt: z.string().optional() });
export type ReferenceDto = z.infer<typeof ReferenceDto>;

export const JobStatus = z.enum(['queued', 'running', 'done', 'stopped', 'failed']);
export type JobStatus = z.infer<typeof JobStatus>;

export const JobStepStatus = z.enum(['pending', 'running', 'done', 'failed']);
export type JobStepStatus = z.infer<typeof JobStepStatus>;

/** Background generation job (thesis table 3.9); also the payload of every SSE event on /api/jobs/:id/events. */
export const JobDto = z.object({
  id: z.string(),
  courseId: z.string(),
  type: z.string(),
  status: JobStatus,
  steps: z.array(z.object({ name: z.string(), status: JobStepStatus, attempts: z.number(), error: z.string().optional() })),
  progress: z.object({ done: z.number(), total: z.number(), label: z.string().optional() }).optional(),
  cost: z.number(),
  costLimit: z.number(),
  error: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type JobDto = z.infer<typeof JobDto>;

// Client views of the content: answers, explanations and reference solutions are absent until a graded attempt.
// `done`: a lecture marked read or a task with a graded attempt; `attempt`: the latest one;
// `gradingsLeft`: open / practice only, model gradings still allowed (FR-25).
const resourceBase = {
  id: z.string(),
  order: z.number(),
  objectives: z.array(z.string()),
  version: z.number(),
  done: z.boolean(),
  attempt: AttemptDto.optional(),
  gradingsLeft: z.number().optional(),
};
export const ResourceDto = z.discriminatedUnion('type', [
  z.object({ ...resourceBase, type: z.literal('lecture'), content: LectureContent.extend({ references: z.array(ReferenceDto) }) }),
  z.object({ ...resourceBase, type: z.literal('mcq'), content: McqFields.partial({ correct: true, explanation: true }) }),
  z.object({ ...resourceBase, type: z.literal('open'), content: OpenContent }),
  z.object({ ...resourceBase, type: z.literal('practice'), content: PracticeContent }),
  z.object({ ...resourceBase, type: z.literal('code'), content: CodeFields.partial({ solution: true }) }),
]);
export type ResourceDto = z.infer<typeof ResourceDto>;

export const ModuleDto = z.object({
  id: z.string(),
  order: z.number(),
  title: z.string(),
  kind: ModuleKind,
  status: ModuleStatus,
  objectives: z.array(Objective),
  progress: z.number(),
  resources: z.array(ResourceDto),
});
export type ModuleDto = z.infer<typeof ModuleDto>;

const courseBase = {
  id: z.string(),
  title: z.string(),
  language: Language,
  status: CourseStatus,
  topics: z.array(Topic),
  targetMastery: z.number(),
  createdAt: z.string(),
};

/** Item of "my courses"; `progress` as defined by `progress()` in server modules/grading/service.ts, 0..1. */
/** `copied`: joined from the catalogue or a share link (`sourceCourse` set). */
/** `route`: the main modules in order, for the course's route on the home page. */
export const CourseSummaryDto = z.object({
  ...courseBase,
  moduleCount: z.number(),
  progress: z.number(),
  copied: z.boolean(),
  route: z.array(z.object({ title: z.string(), status: ModuleStatus })),
});
export type CourseSummaryDto = z.infer<typeof CourseSummaryDto>;

/** One change of P(L): a graded task attempt (`resourceId`), or a diagnostic answer (no `resourceId`). */
export const MasteryChangeDto = z.object({
  at: z.string(),
  resourceId: z.string().optional(),
  score: z.number().optional(),
  correct: z.boolean().optional(),
  probability: z.number(),
});
export type MasteryChangeDto = z.infer<typeof MasteryChangeDto>;

export const MasteryDto = z.object({ topic: z.string(), probability: z.number(), history: z.array(MasteryChangeDto) });
export type MasteryDto = z.infer<typeof MasteryDto>;

const offerTopic = z.object({ id: z.string(), title: z.string(), probability: z.number() });

/**
 * A decision the learner owes before the next module opens (FR-29/30), derived from stored state (modules/mastery/adaptation.ts).
 * `reinforce`: topics of the finished module `moduleId` are below `target`; `canReinforce` is false when every weak topic has
 * used its remediations (or the last remediation job hit its cost limit); `nextModuleId` is absent after the last module;
 * `lastJob` is a remediation job for this module that failed or stopped. `reinforcing`: the learner chose to reinforce and
 * the job is running. `skip`: every topic of the locked module `moduleId` is at or above `threshold`.
 */
export const OfferDto = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('reinforce'),
    moduleId: z.string(),
    weakTopics: z.array(offerTopic),
    target: z.number(),
    canReinforce: z.boolean(),
    nextModuleId: z.string().optional(),
    lastJob: JobDto.optional(),
  }),
  z.object({ kind: z.literal('reinforcing'), moduleId: z.string(), job: JobDto }),
  z.object({ kind: z.literal('skip'), moduleId: z.string(), topics: z.array(offerTopic), threshold: z.number() }),
]);
export type OfferDto = z.infer<typeof OfferDto>;

/** POST /courses/:id/adaptation: the learner's answer to the current offer about `moduleId`. */
export const AdaptationBody = z
  .object({ moduleId: ObjectIdString, action: z.enum(['reinforce', 'continue', 'skip', 'take']) })
  .strict();
export type AdaptationBody = z.infer<typeof AdaptationBody>;

/** PATCH /courses/:id/target: the learner's target mastery after creation. */
export const TargetBody = z.object({ targetMastery: TargetMastery }).strict();

/** Response of the adaptation and target endpoints: the offer that is pending now, if any. */
export const AdaptationDto = z.object({ targetMastery: z.number(), offer: OfferDto.nullable() });
export type AdaptationDto = z.infer<typeof AdaptationDto>;

export const CourseDto = z.object({
  ...courseBase,
  grounded: z.boolean(),
  visibility: Visibility,
  /** Main modules only: remediation modules are extra material and do not move course progress. */
  progress: z.number(),
  /** P(L) per topic id with its latest changes, oldest first (FR-27). */
  mastery: z.array(MasteryDto),
  offer: OfferDto.nullable(),
  modules: z.array(ModuleDto),
});
export type CourseDto = z.infer<typeof CourseDto>;

/** What happened after the learner finished a module (every task graded): the next module opened, or an offer. */
export const ModuleFinishedDto = z.object({ moduleId: z.string(), openedModuleId: z.string().optional(), offer: OfferDto.optional() });
export type ModuleFinishedDto = z.infer<typeof ModuleFinishedDto>;

/** Response of POST /courses/:courseId/resources/:resourceId/attempts. */
export const AttemptResultDto = z.object({ attempt: AttemptDto, moduleFinished: ModuleFinishedDto.optional() });
export type AttemptResultDto = z.infer<typeof AttemptResultDto>;

export const SourceStatus = z.enum(['proposed', 'approved', 'rejected', 'indexed', 'failed']);
export type SourceStatus = z.infer<typeof SourceStatus>;

/** A course source (thesis table 3.6); `error` says why indexing failed. */
export const SourceDto = z.object({
  id: z.string(),
  origin: z.enum(['upload', 'web']),
  title: z.string(),
  url: z.string().optional(),
  summary: z.string().optional(),
  status: SourceStatus,
  chunkCount: z.number(),
  error: z.string().optional(),
});
export type SourceDto = z.infer<typeof SourceDto>;

/** GET /courses/:id/sources: the sources step of the wizard. Jobs are the latest of their type. */
export const SourcesStateDto = z.object({
  sources: z.array(SourceDto),
  searchJob: JobDto.optional(),
  indexJob: JobDto.optional(),
  searchesLeft: z.number(),
  limits: z.object({ maxFileBytes: z.number(), maxFiles: z.number() }),
});
export type SourcesStateDto = z.infer<typeof SourcesStateDto>;

/** PATCH /courses/:id/sources/:sourceId — reject or restore a proposed web source. */
export const SourcePatchBody = z.object({ status: z.enum(['proposed', 'rejected']) }).strict();
