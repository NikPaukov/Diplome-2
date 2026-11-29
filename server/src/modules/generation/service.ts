import type { CourseStatus, CreationDto, Language } from '@stezhka/shared';
import type { Types } from 'mongoose';
import { AppError } from '../../lib/http';
import type { CourseDoc } from '../../models/course';
import { GenerationJob } from '../../models/generation-job';
import { LearnerProfile } from '../../models/learner-profile';
import { getSettings } from '../../models/settings';
import { type JobType, toJobDto } from '../jobs/service';
import { masteryOf } from '../mastery/service';
import { type StoredDiagnostic, toQuestionDtos } from './diagnostic';
import { type StoredSyllabus, toSyllabusDto } from './syllabus';

/** Prompts name the language of the materials in words; the model writes everything in it. */
export const LANGUAGE_NAME: Record<Language, string> = { uk: 'Ukrainian', en: 'English' };

const STEP_JOB: Partial<Record<CourseStatus, JobType>> = {
  draft: 'topics',
  diagnostic: 'diagnostic',
  syllabus: 'syllabus',
  generating: 'content',
  failed: 'content',
};

export const latestJob = (courseId: Types.ObjectId, type: JobType) =>
  GenerationJob.findOne({ course: courseId, type }).sort({ _id: -1 });

/** 409 while a job of `type` is queued or running for the course: its result would overwrite the change. */
export async function assertIdle(courseId: Types.ObjectId, type: JobType) {
  if (await GenerationJob.exists({ course: courseId, type, status: { $in: ['queued', 'running'] } })) {
    throw new AppError(409, 'JOB_IN_PROGRESS', `A ${type} job is still running for this course`);
  }
}

export const wrongStatus = (expected: CourseStatus) =>
  new AppError(409, 'WRONG_COURSE_STATUS', `The course is not at the ${expected} step`);

export async function creationDto(course: CourseDoc): Promise<CreationDto> {
  const type = STEP_JOB[course.status];
  const [profile, job, mastery, settings] = await Promise.all([
    LearnerProfile.findById(course.profile).orFail(),
    type ? latestJob(course._id, type) : null,
    masteryOf(course.owner, course._id),
    getSettings(),
  ]);
  return {
    course: {
      id: course.id,
      title: course.title,
      status: course.status,
      language: course.language,
      topics: course.topics.map(({ id, title }) => ({ id, title })),
      targetMastery: course.targetMastery,
      grounded: course.grounded,
    },
    questionnaire: {
      topic: profile.topic,
      goal: profile.goal,
      level: profile.level,
      hoursPerWeek: profile.hoursPerWeek,
      weeks: profile.weeks,
      targetMastery: course.targetMastery,
      language: profile.language,
    },
    job: job ? toJobDto(job) : null,
    diagnostic: course.diagnostic ? toQuestionDtos(course.diagnostic as StoredDiagnostic) : null,
    mastery,
    syllabus: course.syllabus ? toSyllabusDto(course.syllabus as StoredSyllabus, settings) : null,
  };
}
