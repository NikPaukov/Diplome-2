import { z } from 'zod';
import { Language, Level } from './content';
import { PageQuery, TargetMastery, Visibility } from './dto';

// Sharing and catalogue (FR-32 – FR-35). What others see is an allow-list: these schemas strip every other key,
// so nothing of the author's learning (progress, mastery, attempts, remediation, explanations), questionnaire
// (goal, target) or uploaded material can reach a guest even if a caller passes it in.

/** Catalogue card. `topics`: sub-topic titles; `moduleCount`: main modules. */
export const CatalogItemDto = z.object({
  id: z.string(),
  title: z.string(),
  language: Language,
  level: Level,
  topics: z.array(z.string()),
  moduleCount: z.number(),
});
export type CatalogItemDto = z.infer<typeof CatalogItemDto>;

/** Public preview (UC-14 step 2): the card plus the programme, main module titles with their objectives. */
export const CoursePreviewDto = CatalogItemDto.omit({ id: true }).extend({
  modules: z.array(z.object({ title: z.string(), objectives: z.array(z.string()) })),
});
export type CoursePreviewDto = z.infer<typeof CoursePreviewDto>;

/** GET /catalog: `q` searches titles and sub-topic titles as plain text (never a pattern). */
export const CatalogQuery = PageQuery.extend({
  q: z.string().trim().max(100).optional(),
  language: Language.optional(),
  level: Level.optional(),
});
export type CatalogQuery = z.infer<typeof CatalogQuery>;

/** Owner's view of the access settings. `canShare`: a ready original (copies are never shared). */
export const SharingDto = z.object({
  visibility: Visibility,
  shareToken: z.string().optional(),
  hiddenByAdmin: z.boolean(),
  canShare: z.boolean(),
});
export type SharingDto = z.infer<typeof SharingDto>;

export const VisibilityBody = z.object({ visibility: Visibility }).strict();
export type VisibilityBody = z.infer<typeof VisibilityBody>;

/** The joiner's own starting point (FR-35). */
export const JoinBody = z.object({ level: Level, targetMastery: TargetMastery }).strict();
export type JoinBody = z.infer<typeof JoinBody>;

/** `existing`: the learner had already joined, this is that copy. */
export const JoinResultDto = z.object({ courseId: z.string(), existing: z.boolean() });
export type JoinResultDto = z.infer<typeof JoinResultDto>;
