import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { setup } from '../src/setup';

export async function createApp({ throttle = false } = {}) {
  const guard = jest.spyOn(ThrottlerGuard.prototype, 'canActivate');
  if (throttle) guard.mockRestore();
  else guard.mockResolvedValue(true);

  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = setup(module.createNestApplication<NestExpressApplication>());
  await app.init();

  const db = app.get(DataSource);
  await db.runMigrations();
  await db.query('TRUNCATE "users" CASCADE');
  return { app, db, api: request(app.getHttpServer()) };
}

export const ada = {
  email: 'ada@example.com',
  password: 'correct horse',
  full_name: 'Ada',
};

/** The cookie as a browser would send it back. */
export function cookieFrom(response: request.Response, name: string) {
  const header = response.headers['set-cookie'] as unknown as
    | string[]
    | undefined;
  return header?.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
}
