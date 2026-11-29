import type { CourseDto, CourseSummaryDto, Page } from '@stezhka/shared';
import mongoose, { type Types } from 'mongoose';
import { AppError } from '../../lib/http';
import { Attempt } from '../../models/attempt';
import { Chunk } from '../../models/chunk';
import { Course, type CourseDoc } from '../../models/course';
import { Explanation } from '../../models/explanation';
import { GenerationJob } from '../../models/generation-job';
import { LearnerProfile } from '../../models/learner-profile';
import { Mastery } from '../../models/mastery';
import { Module } from '../../models/module';
import { Resource } from '../../models/resource';
import { SourceDocument } from '../../models/source-document';
import { courseBaseDto, toCourseDto, toModuleDto, toResourceDto } from './dto';

/** The course if `userId` owns it; otherwise 404, so other learners cannot probe for ids (FR-2). */
export async function getOwnedCourse(userId: Types.ObjectId, courseId: string): Promise<CourseDoc> {
  const course = /^[0-9a-f]{24}$/i.test(courseId) ? await Course.findOne({ _id: courseId, owner: userId }) : null;
  if (!course) throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
  return course;
}

async function countByCourse(model: mongoose.Model<any>, ids: Types.ObjectId[], match: object): Promise<Map<string, number>> {
  const rows: { _id: Types.ObjectId; n: number }[] = await model.aggregate([
    { $match: { course: { $in: ids }, ...match } },
    { $group: { _id: '$course', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

export async function listCourses(userId: Types.ObjectId, page: number, limit: number): Promise<Page<CourseSummaryDto>> {
  const filter = { owner: userId };
  const [courses, total] = await Promise.all([
    Course.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Course.countDocuments(filter),
  ]);
  const ids = courses.map((c) => c._id);
  const [modules, tasks, graded] = await Promise.all([
    countByCourse(Module, ids, {}),
    countByCourse(Resource, ids, { type: { $ne: 'lecture' } }),
    Attempt.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { course: { $in: ids }, user: userId, status: 'graded' } },
      { $group: { _id: { course: '$course', resource: '$resource' } } },
      { $group: { _id: '$_id.course', n: { $sum: 1 } } },
    ]),
  ]);
  const done = new Map(graded.map((r) => [String(r._id), r.n]));
  const items = courses.map((c) => {
    const taskCount = tasks.get(c.id) ?? 0;
    return {
      ...courseBaseDto(c),
      moduleCount: modules.get(c.id) ?? 0,
      progress: taskCount ? (done.get(c.id) ?? 0) / taskCount : 0,
    };
  });
  return { items, total, page, limit };
}

export async function getCourseDto(course: CourseDoc, userId: Types.ObjectId): Promise<CourseDto> {
  const [modules, resources, graded] = await Promise.all([
    Module.find({ course: course._id }).sort({ order: 1 }),
    Resource.find({ course: course._id }).sort({ order: 1 }),
    Attempt.distinct('resource', { course: course._id, user: userId, status: 'graded' }),
  ]);
  const revealed = new Set(graded.map(String));
  return toCourseDto(
    course,
    modules.map((m) =>
      toModuleDto(
        m,
        resources.filter((r) => r.module.equals(m._id)).map((r) => toResourceDto(r, revealed.has(r.id))),
      ),
    ),
  );
}

/** Deletes a course with everything hanging off it, atomically. LlmCall records stay as cost history. */
export async function deleteCourse(courseId: Types.ObjectId): Promise<void> {
  await mongoose.connection.transaction(async (session) => {
    const course = await Course.findById(courseId).session(session);
    if (!course) return;
    const owned: mongoose.Model<any>[] = [Module, Resource, Attempt, Mastery, SourceDocument, Chunk, Explanation, GenerationJob];
    // Sequential on purpose: operations of one transaction must not run concurrently.
    for (const model of owned) await model.deleteMany({ course: courseId }, { session });
    await LearnerProfile.deleteOne({ _id: course.profile }, { session });
    await course.deleteOne({ session });
  });
}
