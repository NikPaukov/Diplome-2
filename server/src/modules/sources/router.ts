import { SourcePatchBody } from '@stezhka/shared';
import express, { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { AppError, validate } from '../../lib/http';
import { requireCourseOwner } from '../courses/middleware';
import { toJobDto } from '../jobs/service';
import { LIMITS, confirm, getState, removeUpload, setStatus, skip, startSearch, toSourceDto, upload } from './service';

export const router = Router();
const base = '/courses/:courseId/sources';

// The file is the raw request body (no multipart parser needed); its name travels in `?name=`.
const rawBody = express.raw({ type: () => true, limit: LIMITS.maxFileBytes });
const fileBody: RequestHandler = (req, res, next) =>
  rawBody(req, res, (err?: { type?: string }) =>
    next(err?.type === 'entity.too.large' ? new AppError(413, 'FILE_TOO_LARGE', `At most ${LIMITS.maxFileBytes} bytes per file`) : err),
  );

router.get(base, requireCourseOwner, async (req, res) => {
  res.json(await getState(req.course!));
});

router.post(`${base}/search`, requireCourseOwner, async (req, res) => {
  res.status(202).json(toJobDto(await startSearch(req.course!, req.user!._id)));
});

router.post(`${base}/upload`, requireCourseOwner, fileBody, async (req, res) => {
  const { name } = validate(z.object({ name: z.string().trim().min(1).max(200) }), req.query);
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  res.status(201).json(toSourceDto(await upload(req.course!, name, body)));
});

router.patch(`${base}/:sourceId`, requireCourseOwner, async (req, res) => {
  const { status } = validate(SourcePatchBody, req.body);
  res.json(toSourceDto(await setStatus(req.course!, String(req.params.sourceId), status)));
});

router.delete(`${base}/:sourceId`, requireCourseOwner, async (req, res) => {
  await removeUpload(req.course!, String(req.params.sourceId));
  res.status(204).end();
});

router.post(`${base}/confirm`, requireCourseOwner, async (req, res) => {
  res.status(202).json(toJobDto(await confirm(req.course!, req.user!._id)));
});

router.post(`${base}/skip`, requireCourseOwner, async (req, res) => {
  await skip(req.course!);
  res.status(204).end();
});
