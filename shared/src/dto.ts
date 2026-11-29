import { z } from 'zod';
import {
  CodeFields,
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

// Client views of the content: answers, explanations and reference solutions are absent until a graded attempt.
const resourceBase = { id: z.string(), order: z.number(), objectives: z.array(z.string()), version: z.number() };
export const ResourceDto = z.discriminatedUnion('type', [
  z.object({ ...resourceBase, type: z.literal('lecture'), content: LectureContent }),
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

/** Item of "my courses"; `progress` = share of tasks with a graded attempt, 0..1. */
export const CourseSummaryDto = z.object({ ...courseBase, moduleCount: z.number(), progress: z.number() });
export type CourseSummaryDto = z.infer<typeof CourseSummaryDto>;

export const CourseDto = z.object({
  ...courseBase,
  grounded: z.boolean(),
  visibility: Visibility,
  modules: z.array(ModuleDto),
});
export type CourseDto = z.infer<typeof CourseDto>;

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
