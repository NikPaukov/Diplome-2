import type { Request, RequestHandler } from 'express';
import { config } from '../../config';
import { AppError } from '../../lib/http';
import type { UserDoc } from '../../models/user';
import { userFromDevEmail, userFromToken } from './service';

declare global {
  namespace Express {
    interface Request {
      user?: UserDoc;
    }
  }
}

/** Sets `req.user` from `Authorization: Bearer`, or from `X-Dev-User` when DEV_AUTH=1; 401 otherwise. */
export async function authenticate(req: Request): Promise<UserDoc> {
  if (req.user) return req.user;
  const auth = req.get('authorization');
  const devUser = req.get('x-dev-user');
  if (auth?.startsWith('Bearer ')) req.user = await userFromToken(auth.slice(7));
  else if (config.devAuth && devUser) req.user = await userFromDevEmail(devUser);
  else throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return req.user;
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  await authenticate(req);
  next();
};

export const requireAdmin: RequestHandler = async (req, _res, next) => {
  if ((await authenticate(req)).role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'Administrator role required');
  next();
};
