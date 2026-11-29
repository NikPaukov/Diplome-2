import { PageQuery } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { requireCourseOwner } from '../courses/middleware';
import { listAttempts, submitAttempt } from './service';

export const router = Router();

/** 201 with a graded attempt; 202 when an open / practice answer is stored but the model could not grade it yet. */
router.post('/courses/:courseId/resources/:resourceId/attempts', requireCourseOwner, async (req, res) => {
  const result = await submitAttempt(req.course!, String(req.params.resourceId), req.user!._id, req.body);
  res.status(result.attempt.status === 'graded' ? 201 : 202).json(result);
});

router.get('/courses/:courseId/resources/:resourceId/attempts', requireCourseOwner, async (req, res) => {
  const { page, limit } = validate(PageQuery, req.query);
  res.json(await listAttempts(req.course!, String(req.params.resourceId), req.user!._id, page, limit));
});
