import { z } from 'zod';

export const Language = z.enum(['uk', 'en']);
export type Language = z.infer<typeof Language>;

export const Level = z.enum(['beginner', 'intermediate', 'advanced']);
export type Level = z.infer<typeof Level>;

export const ObjectIdString = z.string().regex(/^[0-9a-f]{24}$/i, 'Expected an ObjectId');

/** Sub-topic of a course; mastery is tracked per topic id. */
export const Topic = z.object({ id: z.string().min(1), title: z.string().min(1) });
export type Topic = z.infer<typeof Topic>;

/** Learning objective of a module; belongs to exactly one topic. */
export const Objective = z.object({ id: z.string().min(1), text: z.string().min(1), topic: z.string().min(1) });
export type Objective = z.infer<typeof Objective>;

export const ResourceType = z.enum(['lecture', 'mcq', 'open', 'practice', 'code']);
export type ResourceType = z.infer<typeof ResourceType>;

export const Citation = z.object({ n: z.number().int().positive(), chunkId: ObjectIdString });
export type Citation = z.infer<typeof Citation>;

/** Empty `citations` means the lecture is not grounded in sources (FR-10). */
export const LectureContent = z.object({ markdown: z.string().min(1), citations: z.array(Citation) });
export type LectureContent = z.infer<typeof LectureContent>;

// Unrefined bases: client DTOs are derived from them (refined object schemas cannot be reshaped).
export const McqFields = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2),
  correct: z.array(z.number().int().nonnegative()).min(1),
  multiple: z.boolean(),
  explanation: z.string().min(1),
});
export const McqContent = McqFields.refine(
  (c) =>
    c.correct.every((i) => i < c.options.length) &&
    new Set(c.correct).size === c.correct.length &&
    (c.multiple || c.correct.length === 1),
  { message: 'correct must hold distinct option indexes, exactly one unless multiple', path: ['correct'] },
);
export type McqContent = z.infer<typeof McqContent>;

export const Rubric = z.array(z.object({ criterion: z.string().min(1), maxPoints: z.number().int().positive() })).min(1);
export type Rubric = z.infer<typeof Rubric>;

export const OpenContent = z.object({ question: z.string().min(1), rubric: Rubric });
export type OpenContent = z.infer<typeof OpenContent>;

export const PracticeContent = z.object({ statement: z.string().min(1), rubric: Rubric });
export type PracticeContent = z.infer<typeof PracticeContent>;

export const CodeLanguage = z.enum(['javascript', 'python']);
export type CodeLanguage = z.infer<typeof CodeLanguage>;

export const CodeTest = z.object({
  name: z.string().min(1),
  args: z.array(z.json()),
  expected: z.json(),
  hidden: z.boolean(),
});
export type CodeTest = z.infer<typeof CodeTest>;

export const CodeFields = z.object({
  statement: z.string().min(1),
  language: CodeLanguage,
  entrypoint: z.string().regex(/^[A-Za-z_$][\w$]*$/, 'Expected a function name'),
  starterCode: z.string(),
  solution: z.string().min(1),
  tests: z.array(CodeTest),
});
export const CodeContent = CodeFields.refine(
  (c) => c.tests.filter((t) => !t.hidden).length >= 3 && c.tests.filter((t) => t.hidden).length >= 3,
  { message: 'At least 3 public and 3 hidden tests are required', path: ['tests'] },
);
export type CodeContent = z.infer<typeof CodeContent>;

/** What a Resource document stores besides its placement: `type` + matching `content`. */
export const ResourceBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('lecture'), content: LectureContent }),
  z.object({ type: z.literal('mcq'), content: McqContent }),
  z.object({ type: z.literal('open'), content: OpenContent }),
  z.object({ type: z.literal('practice'), content: PracticeContent }),
  z.object({ type: z.literal('code'), content: CodeContent }),
]);
export type ResourceBody = z.infer<typeof ResourceBody>;
