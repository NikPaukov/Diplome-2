import { z } from 'zod';
import { JobDto } from './dto';

/** POST /courses/:id/resources/:resourceId/regenerate (FR-22): what the learner wants changed. */
export const RegenerateBody = z.object({ comment: z.string().trim().min(3).max(1000) }).strict();
export type RegenerateBody = z.infer<typeof RegenerateBody>;

/** Regenerations left for a resource and its latest regeneration job (null when there was none). */
export const RegenerationDto = z.object({ left: z.number(), limit: z.number(), job: JobDto.nullable() });
export type RegenerationDto = z.infer<typeof RegenerationDto>;

/** "Explain differently" (FR-31, UC-11): a small fixed set of ways, no free-text request. */
export const ExplainMode = z.enum(['simpler', 'examples']);
export type ExplainMode = z.infer<typeof ExplainMode>;

export const ExplainBody = z.object({ mode: ExplainMode }).strict();

export const ExplanationDto = z.object({ id: z.string(), mode: ExplainMode, markdown: z.string(), createdAt: z.string() });
export type ExplanationDto = z.infer<typeof ExplanationDto>;

/** A lecture's explanations for this learner (newest first), generations left, and the latest explain job. */
export const ExplanationsDto = z.object({ items: z.array(ExplanationDto), left: z.number(), limit: z.number(), job: JobDto.nullable() });
export type ExplanationsDto = z.infer<typeof ExplanationsDto>;
