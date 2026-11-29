import { CatalogQuery, JoinBody, VisibilityBody } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { requireAuth } from '../access/middleware';
import { requireCourseOwner } from './middleware';
import { joinCourse, linkedCourse, listCatalog, listedCourse, previewDto, regenerateToken, setVisibility, sharingDto } from './sharing';

export const router = Router();

// Owner: access settings (UC-13)
router.get('/courses/:courseId/sharing', requireCourseOwner, (req, res) => {
  res.json(sharingDto(req.course!));
});

router.put('/courses/:courseId/visibility', requireCourseOwner, async (req, res) => {
  res.json(await setVisibility(req.course!, validate(VisibilityBody, req.body).visibility));
});

router.post('/courses/:courseId/share-token', requireCourseOwner, async (req, res) => {
  res.json(await regenerateToken(req.course!));
});

// Guests: catalogue and previews (FR-34)
router.get('/catalog', async (req, res) => {
  res.json(await listCatalog(validate(CatalogQuery, req.query)));
});

router.get('/catalog/:courseId', async (req, res) => {
  res.json(await previewDto(await listedCourse(String(req.params.courseId))));
});

router.get('/shared/:token', async (req, res) => {
  res.json(await previewDto(await linkedCourse(String(req.params.token))));
});

// Learners: join (FR-35, UC-14)
router.post('/catalog/:courseId/join', requireAuth, async (req, res) => {
  const body = validate(JoinBody, req.body);
  const result = await joinCourse(await listedCourse(String(req.params.courseId)), req.user!._id, body);
  res.status(result.existing ? 200 : 201).json(result);
});

router.post('/shared/:token/join', requireAuth, async (req, res) => {
  const body = validate(JoinBody, req.body);
  const result = await joinCourse(await linkedCourse(String(req.params.token)), req.user!._id, body);
  res.status(result.existing ? 200 : 201).json(result);
});
