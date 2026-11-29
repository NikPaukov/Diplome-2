import { AdaptationBody, TargetBody } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { requireCourseOwner } from '../courses/middleware';
import { act, setTarget } from './adaptation';

export const router = Router();

/** The learner's answer to the pending reinforce / skip offer (FR-29/30); answers with the offer pending now. */
router.post('/courses/:courseId/adaptation', requireCourseOwner, async (req, res) => {
  res.json(await act(req.course!, req.user!._id, validate(AdaptationBody, req.body)));
});

router.patch('/courses/:courseId/target', requireCourseOwner, async (req, res) => {
  res.json(await setTarget(req.course!, validate(TargetBody, req.body).targetMastery));
});
