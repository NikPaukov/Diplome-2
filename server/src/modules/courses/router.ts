import { PageQuery } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { requireAuth } from '../access/middleware';
import { requireCourseOwner } from './middleware';
import { getCourseDto, listCourses } from './service';

export const router = Router();

router.get('/courses', requireAuth, async (req, res) => {
  const { page, limit } = validate(PageQuery, req.query);
  res.json(await listCourses(req.user!._id, page, limit));
});

router.get('/courses/:courseId', requireCourseOwner, async (req, res) => {
  res.json(await getCourseDto(req.course!, req.user!._id));
});
