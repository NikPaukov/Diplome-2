import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGO_DB_URI: z.string().optional(),
  AUTH0_DOMAIN: z.string().optional(),
  AUTH0_AUDIENCE: z.string().optional(),
  ADMIN_EMAILS: z.string().default(''),
  DEV_AUTH: z.enum(['0', '1']).default('0'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  LLM_PROVIDER: z.enum(['fake', 'claude-cli', 'anthropic']).optional(),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('Stezhka <no-reply@localhost>'),
  APP_BASE_URL: z.string().optional(),
  MAIL_SECRET: z.string().min(32).optional(),
});

export function loadConfig(source: NodeJS.ProcessEnv) {
  // Empty values (e.g. `MONGO_DB_URI=` copied from .env.example) count as unset.
  const parsed = Env.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')));
  if (!parsed.success) throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    if (env.DEV_AUTH === '1') throw new Error('DEV_AUTH=1 must not be used in production');
    for (const key of ['MONGO_DB_URI', 'AUTH0_DOMAIN', 'AUTH0_AUDIENCE'] as const) {
      if (!env[key]) throw new Error(`${key} is required in production`);
    }
    if (env.LLM_PROVIDER === 'fake') throw new Error('LLM_PROVIDER=fake must not be used in production');
    if (env.SMTP_URL && !env.MAIL_SECRET) throw new Error('MAIL_SECRET is required in production when SMTP_URL is set');
  }
  const defaultProvider = { test: 'fake', development: 'claude-cli', production: 'anthropic' } as const;
  return {
    env: env.NODE_ENV,
    port: env.PORT,
    mongoUri: env.MONGO_DB_URI,
    auth0Domain: env.AUTH0_DOMAIN,
    auth0Audience: env.AUTH0_AUDIENCE,
    adminEmails: new Set(env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)),
    devAuth: env.DEV_AUTH === '1',
    webOrigin: env.WEB_ORIGIN,
    llmProvider: env.LLM_PROVIDER ?? defaultProvider[env.NODE_ENV],
    smtpUrl: env.SMTP_URL,
    mailFrom: env.MAIL_FROM,
    appBaseUrl: (env.APP_BASE_URL ?? env.WEB_ORIGIN).replace(/\/$/, ''),
    mailSecret: env.MAIL_SECRET,
  };
}

export const config = loadConfig(process.env);
