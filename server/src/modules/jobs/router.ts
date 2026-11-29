import type { JobDto } from '@stezhka/shared';
import { Router } from 'express';
import { requireAuth } from '../access/middleware';
import { getJobFor, isTerminal, jobEvents, retry, toJobDto } from './service';

export const router = Router();

const HEARTBEAT_MS = 15_000;

router.get('/jobs/:jobId', requireAuth, async (req, res) => {
  res.json(toJobDto(await getJobFor(req.user!, req.params.jobId as string)));
});

router.post('/jobs/:jobId/retry', requireAuth, async (req, res) => {
  const job = await getJobFor(req.user!, req.params.jobId as string);
  res.json(toJobDto(await retry(job, req.user!.role === 'admin')));
});

/** Server-Sent Events: the current state at once, then every change; closes when the job reaches a terminal state. */
router.get('/jobs/:jobId/events', requireAuth, async (req, res) => {
  const job = await getJobFor(req.user!, req.params.jobId as string);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  // An event emitted just before this subscription can arrive after the current state was read: the same state
  // twice in a row is sent once.
  let last = '';
  const send = (dto: JobDto) => {
    const data = JSON.stringify(dto);
    if (data === last) return;
    last = data;
    res.write(`data: ${data}\n\n`);
    if (isTerminal(dto.status)) res.end();
  };
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), HEARTBEAT_MS);
  jobEvents.on(job.id, send);
  res.on('close', () => {
    clearInterval(heartbeat);
    jobEvents.off(job.id, send);
  });
  send(toJobDto(job));
});
