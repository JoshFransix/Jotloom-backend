import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startRedis } from './redis.mjs';

/** A throwaway database, so the tests need neither Docker nor a setup step. */
export default async function start() {
  const port = 5599;
  const postgres = new EmbeddedPostgres({
    databaseDir: mkdtempSync(join(tmpdir(), 'jotloom-')),
    user: 'jotloom',
    password: 'jotloom',
    port,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
  });
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase('jotloom_test');
  globalThis.postgres = postgres;
  globalThis.redis = await startRedis();

  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: String(port),
    DATABASE_USER: 'jotloom',
    DATABASE_PASSWORD: 'jotloom',
    DATABASE_NAME: 'jotloom_test',
    REDIS_URL:
      process.env.REDIS_URL ??
      `redis://localhost:${globalThis.redis.address().port}`,
    JWT_SECRET: 'only-for-tests-only-for-tests-only',
    FRONTEND_URL: 'http://localhost:9000',
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_CALLBACK_URL: 'http://localhost:3000/auth/google/callback',
  });
}
