import type { CourseDto, ModuleDto, ResourceDto } from '@stezhka/shared';
import type { CourseDoc } from '../../models/course';
import type { ModuleDoc } from '../../models/module';
import type { ResourceDoc } from '../../models/resource';

const SECRET_KEYS = ['correct', 'explanation', 'solution'];

/** Client view of a resource; answers and reference solutions only once the learner has a graded attempt. */
export function toResourceDto(resource: ResourceDoc, revealed: boolean): ResourceDto {
  const content = { ...resource.content };
  if (!revealed) for (const key of SECRET_KEYS) delete content[key];
  return {
    id: resource.id,
    order: resource.order,
    objectives: resource.objectives,
    version: resource.version,
    type: resource.type,
    content,
  } as ResourceDto;
}

export function toModuleDto(module: ModuleDoc, resources: ResourceDto[]): ModuleDto {
  return {
    id: module.id,
    order: module.order,
    title: module.title,
    kind: module.kind,
    status: module.status,
    objectives: module.objectives.map(({ id, text, topic }) => ({ id, text, topic })),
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

export function toCourseDto(course: CourseDoc, modules: ModuleDto[]): CourseDto {
  return { ...courseBaseDto(course), grounded: course.grounded, visibility: course.visibility, modules };
}
