import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { config } from './config';
import { logger } from './lib/logger';

// Fixed port so the dev server and the seed script share one persistent dev database.
const DEV_PORT = 27027;
const DEV_URI = `mongodb://127.0.0.1:${DEV_PORT}/stezhka?directConnection=true`;

/** Connects mongoose; returns a function that disconnects and stops the dev database if this process started it. */
export async function connectDb(): Promise<() => Promise<void>> {
  if (config.mongoUri) {
    await mongoose.connect(config.mongoUri);
    return () => mongoose.disconnect();
  }
  if (config.env !== 'development') throw new Error('MONGO_DB_URI is required');

  try {
    await mongoose.connect(DEV_URI, { serverSelectionTimeoutMS: 1000 });
    logger.info(`Using the running dev database at ${DEV_URI}`);
    return () => mongoose.disconnect();
  } catch {
    await mongoose.disconnect();
  }

  const { MongoMemoryReplSet } = await import('mongodb-memory-server');
  const dbPath = fileURLToPath(new URL('../.data/mongo', import.meta.url));
  await mkdir(dbPath, { recursive: true });
  const replSet = await MongoMemoryReplSet.create({
    replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ port: DEV_PORT, dbPath }],
  });
  await mongoose.connect(DEV_URI);
  logger.info(`Started dev database (${dbPath}) at ${DEV_URI}`);
  return async () => {
    await mongoose.disconnect();
    await replSet.stop({ doCleanup: false });
  };
}
