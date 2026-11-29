import type { CourseDto, ModuleDto, ReferenceDto, ResourceDto } from '@stezhka/shared';
import type { CourseDoc } from '../../models/course';
import type { ModuleDoc } from '../../models/module';
import type { ResourceDoc } from '../../models/resource';
import { type AttemptSummary, toAttemptDto } from '../grading/service';

const SECRET_KEYS = ['correct', 'explanation', 'solution'];

/**
 * Client view of a resource. Reveal rules: an MCQ's `correct` and `explanation` after any graded attempt; a code
 * task's `solution` only after an attempt that passed every test (earlier it would spoil the retry). Hidden tests,
 * expected values included, stay in the DTO because the browser runner needs them; the UI shows only their counts.
 */
export function toResourceDto(
  resource: ResourceDoc,
  summary: AttemptSummary | undefined,
  maxGradings: number,
  references: ReferenceDto[] = [],
): ResourceDto {
  const graded = summary?.graded ?? 0;
  const revealed = resource.type === 'code' ? (summary?.best ?? 0) >= 1 : graded > 0;
  const content = { ...resource.content };
  if (!revealed) for (const key of SECRET_KEYS) delete content[key];
  if (resource.type === 'lecture') content.references = references;
  return {
    id: resource.id,
    order: resource.order,
    objectives: resource.objectives,
    version: resource.version,
    type: resource.type,
    content,
    done: graded > 0,
    attempt: summary && toAttemptDto(summary.latest),
    gradingsLeft: resource.type === 'open' || resource.type === 'practice' ? Math.max(0, maxGradings - graded) : undefined,
  } as ResourceDto;
}

export function toModuleDto(module: ModuleDoc, resources: ResourceDto[], progress: number): ModuleDto {
  return {
    id: module.id,
    order: module.order,
    title: module.title,
    kind: module.kind,
    status: module.status,
    objectives: module.objectives.map(({ id, text, topic }) => ({ id, text, topic })),
    progress,
    resources,
  };
}

export function courseBaseDto(course: CourseDoc) {
  return {
    id: course.id as string,
    title: course.title,
    language: course.language,
    status: course.status,
    topics: course.topics.map(({ id, title }) => ({ id, title })),
    targetMastery: course.targetMastery,
    createdAt: course.createdAt.toISOString(),
  };
}

export function toCourseDto(course: CourseDoc, modules: ModuleDto[], extra: Pick<CourseDto, 'progress' | 'mastery' | 'offer'>): CourseDto {
  return { ...courseBaseDto(course), grounded: course.grounded, visibility: course.visibility, ...extra, modules };
}
