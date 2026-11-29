import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z } from 'zod';
import { logger } from './logger';

/** Error with an HTTP status and a stable `code` the UI translates. */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string = code,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** Parses untrusted input (body, query, params); failure becomes 400 VALIDATION_ERROR. */
export function validate<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', result.error.issues);
  return result.data;
}

export const notFound: RequestHandler = (req) => {
  throw new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`);
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let error: AppError;
  if (err instanceof AppError) error = err;
  else if (err?.expose && typeof err.status === 'number') {
    // body-parser errors: malformed JSON, payload too large
    error = new AppError(err.status, err.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', err.message);
  } else {
    logger.error(`${req.method} ${req.originalUrl} failed: ${err?.stack ?? err}`);
    error = new AppError(500, 'INTERNAL', 'Internal server error');
  }
  res.status(error.status).json({ code: error.code, message: error.message, details: error.details });
};
