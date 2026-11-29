import { DiagnosticAnswersBody, RegenerateSyllabusBody, SyllabusEditBody } from '@stezhka/shared';
import { type Request, type Response, Router } from 'express';
import { AppError, validate } from '../../lib/http';
import { Course } from '../../models/course';
import { requireCourseOwner } from '../courses/middleware';
import { skipDiagnostic, startDiagnostic, submitDiagnostic } from './diagnostic';
import { creationDto } from './service';
import { approveSyllabus, editSyllabus, requestSyllabus } from './syllabus';
import './topics';

export const router = Router();

/** Every action answers with the fresh wizard state. */
const state = async (req: Request, res: Response, status = 200) =>
  res.status(status).json(await creationDto(await Course.findById(req.course!._id).orFail()));

router.get('/courses/:courseId/creation', requireCourseOwner, (req, res) => state(req, res));

router.post('/courses/:courseId/diagnostic', requireCourseOwner, async (req, res) => {
  await startDiagnostic(req.course!, req.user!._id);
  await state(req, res, 202);
});

router.post('/courses/:courseId/diagnostic/answers', requireCourseOwner, async (req, res) => {
  await submitDiagnostic(req.course!, req.user!._id, validate(DiagnosticAnswersBody, req.body));
  await state(req, res);
});

router.post('/courses/:courseId/diagnostic/skip', requireCourseOwner, async (req, res) => {
  await skipDiagnostic(req.course!, req.user!._id);
  await state(req, res);
});

router.post('/courses/:courseId/syllabus', requireCourseOwner, async (req, res) => {
  await requestSyllabus(req.course!, req.user!._id, validate(RegenerateSyllabusBody, req.body ?? {}).comment);
  await state(req, res, 202);
});

router.put('/courses/:courseId/syllabus', requireCourseOwner, async (req, res) => {
  await editSyllabus(req.course!, validate(SyllabusEditBody, req.body));
  await state(req, res);
});

router.post('/courses/:courseId/syllabus/approve', requireCourseOwner, async (req, res) => {
  await approveSyllabus(req.course!);
  await state(req, res);
});

// Placeholder until content generation exists: the content feature replaces this route with the real job start.
router.post('/courses/:courseId/generate', requireCourseOwner, () => {
  throw new AppError(501, 'CONTENT_GENERATION_NOT_IMPLEMENTED', 'Course content generation is not available yet');
});
