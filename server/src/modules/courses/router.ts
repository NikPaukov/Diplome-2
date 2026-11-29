import { PageQuery, Questionnaire, QuestionnairePatch } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { requireAuth } from '../access/middleware';
import { requireCourseOwner } from './middleware';
import { Course } from '../../models/course';
import { creationDto } from '../generation/service';
import { createCourse, getCourseDto, listCourses, updateQuestionnaire } from './service';

export const router = Router();

router.get('/courses', requireAuth, async (req, res) => {
  const { page, limit } = validate(PageQuery, req.query);
  res.json(await listCourses(req.user!._id, page, limit));
});

router.get('/courses/:courseId', requireCourseOwner, async (req, res) => {
  res.json(await getCourseDto(req.course!, req.user!._id));
});

router.post('/courses', requireAuth, async (req, res) => {
  const course = await createCourse(req.user!._id, validate(Questionnaire, req.body));
  res.status(201).json(await creationDto(course));
});

router.patch('/courses/:courseId/questionnaire', requireCourseOwner, async (req, res) => {
  await updateQuestionnaire(req.course!, validate(QuestionnairePatch, req.body));
  res.json(await creationDto(await Course.findById(req.course!._id).orFail()));
});
