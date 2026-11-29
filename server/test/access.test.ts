import express from 'express';
import { generateKeyPair } from 'jose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { config, loadConfig } from '../src/config';
import { errorHandler } from '../src/lib/http';
import { User } from '../src/models/user';
import { requireAdmin } from '../src/modules/access/middleware';
import { bearer, fetchMock } from './auth';

const me = (auth: string) => request(app).get('/api/users/me').set('Authorization', auth);

describe('token verification', () => {
  it('accepts a valid token and creates the user from /userinfo once', async () => {
    const alice = { sub: 'auth0|alice', email: 'Alice@Example.com', email_verified: true, name: 'Alice' };
    const res = await me(await bearer(alice));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ email: 'alice@example.com', name: 'Alice', role: 'learner', language: 'uk', emailNotifications: true });

    const userinfoCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/userinfo')).length;
    const before = userinfoCalls();
    expect((await me(await bearer(alice))).status).toBe(200);
    expect(userinfoCalls()).toBe(before);
    expect(await User.countDocuments({ sub: 'auth0|alice' })).toBe(1);
  });

  it.each([
    ['wrong audience', { audience: 'https://other.api' }],
    ['wrong issuer', { issuer: 'https://evil.example.com/' }],
    ['expired', { expiresAt: Math.floor(Date.now() / 1000) - 60 }],
  ])('rejects a token with %s', async (_name, opts) => {
    const res = await me(await bearer({ sub: 'auth0|mallory', email: 'mallory@example.com' }, opts));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_TOKEN');
  });

  it('rejects a token signed by another key', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const res = await me(await bearer({ sub: 'auth0|mallory', email: 'mallory@example.com' }, { key: privateKey }));
    expect(res.status).toBe(401);
  });

  it('rejects missing credentials and garbage', async () => {
    expect((await request(app).get('/api/users/me')).body.code).toBe('UNAUTHENTICATED');
    expect((await me('Bearer not-a-jwt')).status).toBe(401);
  });

  it('grants admin only to a verified e-mail from ADMIN_EMAILS', async () => {
    const verified = await me(await bearer({ sub: 'google|1', email: 'admin@example.com', email_verified: true }));
    expect(verified.body.role).toBe('admin');
    await User.deleteMany({});
    const unverified = await me(await bearer({ sub: 'auth0|2', email: 'admin@example.com', email_verified: false }));
    expect(unverified.body.role).toBe('learner');
  });

  it('refuses a second sign-in method with an already registered e-mail', async () => {
    await me(await bearer({ sub: 'auth0|bob', email: 'bob@example.com', email_verified: true }));
    const res = await me(await bearer({ sub: 'google|bob', email: 'bob@example.com', email_verified: true }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EMAIL_TAKEN');
  });
});

describe('requireAdmin', () => {
  const adminApp = express().get('/admin', requireAdmin, (_req, res) => void res.json({ ok: true })).use(errorHandler);

  it('lets admins through and stops learners', async () => {
    const admin = await bearer({ sub: 'auth0|root', email: 'admin@example.com', email_verified: true });
    const learner = await bearer({ sub: 'auth0|carol', email: 'carol@example.com', email_verified: true });
    await User.deleteMany({ email: 'admin@example.com' });
    expect((await request(adminApp).get('/admin').set('Authorization', admin)).status).toBe(200);
    expect((await request(adminApp).get('/admin').set('Authorization', learner)).status).toBe(403);
  });
});

describe('PATCH /api/users/me', () => {
  it('updates name, language and notification flag, and rejects other fields', async () => {
    const auth = await bearer({ sub: 'auth0|dave', email: 'dave@example.com', email_verified: true });
    const res = await request(app)
      .patch('/api/users/me')
      .set('Authorization', auth)
      .send({ name: 'Dave', language: 'en', emailNotifications: false });
    expect(res.body).toMatchObject({ name: 'Dave', language: 'en', emailNotifications: false });

    for (const body of [{ role: 'admin' }, { language: 'de' }, { name: '' }]) {
      const bad = await request(app).patch('/api/users/me').set('Authorization', auth).send(body);
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('VALIDATION_ERROR');
    }
    expect((await User.findOne({ sub: 'auth0|dave' }))!.role).toBe('learner');
  });
});

describe('DEV_AUTH', () => {
  it('ignores X-Dev-User unless enabled', async () => {
    const res = await request(app).get('/api/users/me').set('X-Dev-User', 'dev@example.com');
    expect(res.status).toBe(401);

    config.devAuth = true;
    try {
      const dev = await request(app).get('/api/users/me').set('X-Dev-User', 'dev@example.com');
      expect(dev.status).toBe(200);
      expect(dev.body.email).toBe('dev@example.com');
    } finally {
      config.devAuth = false;
    }
  });

  it('refuses to boot in production', () => {
    const prod = { NODE_ENV: 'production', MONGO_DB_URI: 'mongodb://db', AUTH0_DOMAIN: 'x.auth0.com', AUTH0_AUDIENCE: 'api' };
    expect(() => loadConfig({ ...prod, DEV_AUTH: '1' })).toThrow(/DEV_AUTH/);
    expect(() => loadConfig({ ...prod, AUTH0_DOMAIN: '' })).toThrow(/AUTH0_DOMAIN/);
    expect(loadConfig(prod).devAuth).toBe(false);
    expect(loadConfig({ NODE_ENV: 'development', DEV_AUTH: '1' }).devAuth).toBe(true);
  });
});
