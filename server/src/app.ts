import cors from 'cors';
import express from 'express';
import { config } from './config';
import { errorHandler, notFound } from './lib/http';
import { requestLogger } from './lib/logger';
import { router as access } from './modules/access/router';
import { router as admin } from './modules/admin/router';
import { router as courses } from './modules/courses/router';
import { router as sharing } from './modules/courses/sharing-router';
import { router as generation } from './modules/generation/router';
import { router as grading } from './modules/grading/router';
import { router as jobs } from './modules/jobs/router';
import { router as mastery } from './modules/mastery/router';
import { router as notifications } from './modules/notifications/router';
import { router as sources } from './modules/sources/router';

export const app = express();

app.disable('x-powered-by');
app.use(cors({ origin: config.webOrigin }));
app.use(express.json({ limit: '1mb' }));
app.use(requestLogger);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});
app.use('/api', access);
app.use('/api', admin);
app.use('/api', courses);
app.use('/api', sharing);
app.use('/api', generation);
app.use('/api', grading);
app.use('/api', jobs);
app.use('/api', mastery);
app.use('/api', notifications);
app.use('/api', sources);

app.use('/api', notFound);
app.use(errorHandler);
