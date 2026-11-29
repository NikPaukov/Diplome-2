import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/global-setup.ts',
    setupFiles: ['./test/setup.ts'],
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      MONGO_DB_URI: '',
      DEV_AUTH: '0',
      AUTH0_DOMAIN: 'stezhka-test.eu.auth0.com',
      AUTH0_AUDIENCE: 'https://api.stezhka.test',
      ADMIN_EMAILS: 'admin@example.com',
      MAIL_SECRET: 'test-mail-secret-0123456789abcdef0123',
    },
  },
});
