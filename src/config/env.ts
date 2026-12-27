import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MinLength,
  validateSync,
} from 'class-validator';

const toNumber = ({ value }: { value: unknown }) => Number(value);
const url = { require_tld: false, require_protocol: true };

export class Env {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @Transform(toNumber)
  @IsInt()
  PORT = 3000;

  @IsString()
  @IsNotEmpty()
  DATABASE_HOST: string;

  @Transform(toNumber)
  @IsInt()
  DATABASE_PORT = 5432;

  @IsString()
  @IsNotEmpty()
  DATABASE_USER: string;

  @IsString()
  DATABASE_PASSWORD: string;

  @IsString()
  @IsNotEmpty()
  DATABASE_NAME: string;

  @IsString()
  @MinLength(32)
  JWT_SECRET: string;

  @IsUrl(url)
  FRONTEND_URL = 'http://localhost:9000';

  /** Needed only when more than one instance of the server runs. */
  @IsOptional()
  @IsUrl({ ...url, protocols: ['redis', 'rediss'] })
  REDIS_URL?: string;

  /** Set behind a proxy so rate limits see the visitor's address. */
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  TRUST_PROXY = false;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_SECRET?: string;

  @IsOptional()
  @IsUrl(url)
  GOOGLE_CALLBACK_URL?: string;
}

export function validateEnv(values: Record<string, unknown>): Env {
  const filled = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== ''),
  );
  const env = plainToInstance(Env, filled, { exposeDefaultValues: true });
  const errors = validateSync(env);
  if (errors.length > 0) {
    const problems = errors.flatMap(({ constraints }) =>
      Object.values(constraints ?? {}),
    );
    throw new Error(`Invalid environment: ${problems.join(', ')}`);
  }
  return env;
}
