import { DiagnosticAnswersBody, ExplainBody, RegenerateBody, RegenerateSyllabusBody, SyllabusEditBody } from '@stezhka/shared';
import { type Request, type Response, Router } from 'express';
import { validate } from '../../lib/http';
import { Course } from '../../models/course';
import { requireCourseOwner } from '../courses/middleware';
import { skipDiagnostic, startDiagnostic, submitDiagnostic } from './diagnostic';
import { creationDto } from './service';
import { approveSyllabus, editSyllabus, requestSyllabus } from './syllabus';
import { startGeneration } from './content';
import { explanations, requestExplanation } from './explain';
import { regenerationState, requestRegeneration } from './regenerate';
import './remediation'; // registers the remediation job, started from modules/mastery/adaptation.ts
import { startTopics } from './topics';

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

router.post('/courses/:courseId/topics', requireCourseOwner, async (req, res) => {
  await startTopics(req.course!, req.user!._id);
  await state(req, res, 202);
});

router.post('/courses/:courseId/generate', requireCourseOwner, async (req, res) => {
  await startGeneration(req.course!, req.user!._id);
  await state(req, res, 202);
});

router.get('/courses/:courseId/resources/:resourceId/regeneration', requireCourseOwner, async (req, res) => {
  res.json(await regenerationState(req.course!, String(req.params.resourceId)));
});

router.post('/courses/:courseId/resources/:resourceId/regenerate', requireCourseOwner, async (req, res) => {
  const { comment } = validate(RegenerateBody, req.body);
  res.status(202).json(await requestRegeneration(req.course!, String(req.params.resourceId), req.user!._id, comment));
});

router.get('/courses/:courseId/resources/:resourceId/explanations', requireCourseOwner, async (req, res) => {
  res.json(await explanations(req.course!, String(req.params.resourceId), req.user!._id));
});

router.post('/courses/:courseId/resources/:resourceId/explanations', requireCourseOwner, async (req, res) => {
  const { mode } = validate(ExplainBody, req.body);
  res.status(202).json(await requestExplanation(req.course!, String(req.params.resourceId), req.user!._id, mode));
});
