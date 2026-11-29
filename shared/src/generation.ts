import { z } from 'zod';
import { JobDto } from './dto';

/** POST /courses/:id/resources/:resourceId/regenerate (FR-22): what the learner wants changed. */
export const RegenerateBody = z.object({ comment: z.string().trim().min(3).max(1000) }).strict();
export type RegenerateBody = z.infer<typeof RegenerateBody>;

/** Regenerations left for a resource and its latest regeneration job (null when there was none). */
export const RegenerationDto = z.object({ left: z.number(), limit: z.number(), job: JobDto.nullable() });
export type RegenerationDto = z.infer<typeof RegenerationDto>;
