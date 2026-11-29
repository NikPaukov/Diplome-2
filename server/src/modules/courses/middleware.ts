import type { RequestHandler } from 'express';
import type { CourseDoc } from '../../models/course';
import { authenticate } from '../access/middleware';
import { getOwnedCourse } from './service';

declare global {
  namespace Express {
    interface Request {
      course?: CourseDoc;
    }
  }
}

/** For every route with a `:courseId` param: authenticates and sets `req.course` to a course the user owns. */
export const requireCourseOwner: RequestHandler = async (req, _res, next) => {
  const user = await authenticate(req);
  req.course = await getOwnedCourse(user._id, String(req.params.courseId));
  next();
};
