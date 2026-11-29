import { app } from './app';
import { config } from './config';
import { connectDb } from './db';
import { logger } from './lib/logger';
import { resumeJobs } from './modules/jobs/service';
import { startReminders } from './modules/notifications/service';

const stopDb = await connectDb();
const resumed = await resumeJobs();
if (resumed) logger.info(`Resumed ${resumed} unfinished job(s)`);
startReminders();
const server = app.listen(config.port, (err) => {
  if (err) throw err;
  logger.info(`API listening on http://localhost:${config.port}${config.devAuth ? ' (DEV_AUTH on)' : ''}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    server.close();
    await stopDb();
    process.exit(0);
  });
}
