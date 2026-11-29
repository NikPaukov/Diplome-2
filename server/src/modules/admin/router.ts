import { AdminCoursesQuery, type AdminSettingsDto, CallsQuery, HideCourseBody, JobsQuery, Settings, StatsQuery } from '@stezhka/shared';
import { Router } from 'express';
import { validate } from '../../lib/http';
import { getSettings, lastSettingsChange, updateSettings } from '../../models/settings';
import { requireAdmin } from '../access/middleware';
import { listCalls, listJobs, listPublishedCourses, setHidden, stats } from './service';

export const router = Router();

// Every admin route; job retry / resume reuses POST /api/jobs/:id/retry, which already honours the admin role.
router.use('/admin', requireAdmin);

router.get('/admin/stats', async (req, res) => {
  res.json(await stats(validate(StatsQuery, req.query)));
});

router.get('/admin/llm-calls', async (req, res) => {
  res.json(await listCalls(validate(CallsQuery, req.query)));
});

router.get('/admin/jobs', async (req, res) => {
  res.json(await listJobs(validate(JobsQuery, req.query)));
});

async function settingsDto(): Promise<AdminSettingsDto> {
  const [settings, change] = await Promise.all([getSettings(), lastSettingsChange()]);
  const lastChange = change?.at && change.email ? { email: change.email, at: change.at.toISOString(), keys: change.keys } : undefined;
  return { settings, lastChange };
}

router.get('/admin/settings', async (_req, res) => {
  res.json(await settingsDto());
});

/** The whole Settings object (keys left out fall back to their defaults); applied at once, no restart. */
router.put('/admin/settings', async (req, res) => {
  await updateSettings(validate(Settings.strict(), req.body), req.user!);
  res.json(await settingsDto());
});

router.get('/admin/courses', async (req, res) => {
  res.json(await listPublishedCourses(validate(AdminCoursesQuery, req.query)));
});

router.patch('/admin/courses/:courseId', async (req, res) => {
  res.json(await setHidden(req.params.courseId as string, validate(HideCourseBody, req.body).hidden));
});
