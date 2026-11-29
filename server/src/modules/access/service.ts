import type { UpdateMeBody, UserDto } from '@stezhka/shared';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { config } from '../../config';
import { AppError } from '../../lib/http';
import { logger } from '../../lib/logger';
import { User, type UserDoc } from '../../models/user';

const issuer = config.auth0Domain && `https://${config.auth0Domain}/`;
const jwks = issuer ? createRemoteJWKSet(new URL('.well-known/jwks.json', issuer)) : undefined;

const UserInfo = z.object({
  sub: z.string(),
  email: z.email(),
  email_verified: z.boolean().optional(),
  name: z.string().optional(),
  picture: z.string().optional(),
});

/** Verifies an Auth0 access token; creates the user from /userinfo the first time its `sub` is seen. */
export async function userFromToken(token: string): Promise<UserDoc> {
  if (!jwks || !issuer) throw new AppError(401, 'AUTH_NOT_CONFIGURED', 'Token authentication is not configured');
  let sub: string | undefined;
  try {
    ({ payload: { sub } } = await jwtVerify(token, jwks, { issuer, audience: config.auth0Audience }));
  } catch (err) {
    logger.debug(`Token rejected: ${err}`);
  }
  if (!sub) throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired token');

  const existing = await User.findOne({ sub });
  if (existing) return existing;

  const res = await fetch(new URL('userinfo', issuer), { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new AppError(401, 'INVALID_TOKEN', `Userinfo request failed with ${res.status}`);
  const info = UserInfo.safeParse(await res.json());
  if (!info.success || info.data.sub !== sub) throw new AppError(403, 'EMAIL_REQUIRED', 'The account has no e-mail address');
  return createUser({
    sub,
    email: info.data.email,
    emailVerified: info.data.email_verified ?? false,
    name: info.data.name,
    picture: info.data.picture,
  });
}

/** DEV_AUTH seam: the `X-Dev-User` header names the user by e-mail. */
export async function userFromDevEmail(email: string): Promise<UserDoc> {
  const parsed = z.email().safeParse(email.trim().toLowerCase());
  if (!parsed.success) throw new AppError(401, 'INVALID_DEV_USER', 'X-Dev-User must be an e-mail address');
  const sub = `dev|${parsed.data}`;
  return (await User.findOne({ sub })) ?? createUser({ sub, email: parsed.data, emailVerified: true });
}

async function createUser(data: { sub: string; email: string; emailVerified: boolean; name?: string; picture?: string }) {
  const email = data.email.toLowerCase();
  try {
    return await User.create({
      ...data,
      email,
      name: data.name || email.split('@')[0],
      role: data.emailVerified && config.adminEmails.has(email) ? 'admin' : 'learner',
    });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
    // Concurrent first requests of the same user, or the e-mail already belongs to another login.
    const user = await User.findOne({ sub: data.sub });
    if (user) return user;
    throw new AppError(409, 'EMAIL_TAKEN', 'This e-mail is already registered with another sign-in method');
  }
}

export async function updateMe(user: UserDoc, body: UpdateMeBody): Promise<UserDoc> {
  user.set(body);
  return user.save();
}

export function toUserDto(user: UserDoc): UserDto {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name,
    picture: user.picture ?? undefined,
    role: user.role,
    language: user.language,
    emailNotifications: user.emailNotifications,
  };
}
