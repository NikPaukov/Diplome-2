import type { RequestHandler } from 'express';
import winston from 'winston';
import { config } from '../config';

const { combine, timestamp, colorize, printf, json } = winston.format;

export const logger = winston.createLogger({
  level: config.env === 'test' ? 'error' : 'info',
  format:
    config.env === 'production'
      ? combine(timestamp(), json())
      : combine(colorize(), timestamp({ format: 'HH:mm:ss.SSS' }), printf((i) => `[${i.timestamp}] ${i.level}: ${i.message}`)),
  transports: [new winston.transports.Console()],
});

// Bodies are not logged: they carry learners' answers and personal data.
export const requestLogger: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.on('finish', () =>
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${Math.round(performance.now() - start)}ms`),
  );
  next();
};
