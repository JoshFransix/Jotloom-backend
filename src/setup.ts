import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Env } from './config/env';

/** Shared with the tests, so they run against the same app. */
export function setup(app: NestExpressApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  if (config.get('TRUST_PROXY')) app.set('trust proxy', 1);

  // Room for a batch of notes from a device that was offline for a while.
  app.useBodyParser('json', { limit: '6mb' });
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: config.get('FRONTEND_URL'), credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();
  return app;
}
