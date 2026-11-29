import cors from 'cors';
import express from 'express';
import { config } from './config';
import { errorHandler, notFound } from './lib/http';
import { requestLogger } from './lib/logger';
import { router as access } from './modules/access/router';
import { router as courses } from './modules/courses/router';
import { router as jobs } from './modules/jobs/router';

export const app = express();

app.disable('x-powered-by');
app.use(cors({ origin: config.webOrigin }));
app.use(express.json({ limit: '1mb' }));
app.use(requestLogger);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});
app.use('/api', access);
app.use('/api', courses);
app.use('/api', jobs);

app.use('/api', notFound);
app.use(errorHandler);
