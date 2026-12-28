import { validateEnv } from './env';

const valid = {
  DATABASE_HOST: 'localhost',
  DATABASE_USER: 'jotloom',
  DATABASE_PASSWORD: 'x',
  DATABASE_NAME: 'jotloom',
  JWT_SECRET: 'a'.repeat(32),
};

describe('validateEnv', () => {
  it('fills in defaults and converts numbers', () => {
    const env = validateEnv({ ...valid, DATABASE_PORT: '6000', PORT: '' });
    expect(env).toMatchObject({ DATABASE_PORT: 6000, PORT: 3000 });
  });

  it('reads TRUST_PROXY as a word', () => {
    expect(validateEnv({ ...valid, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(
      false,
    );
    expect(validateEnv({ ...valid, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(
      true,
    );
  });

  it('names what is wrong without printing the value', () => {
    expect(() => validateEnv({ ...valid, JWT_SECRET: 'short' })).toThrow(
      /JWT_SECRET must be longer/,
    );
    expect(() => validateEnv({ ...valid, JWT_SECRET: 'short' })).not.toThrow(
      /short/,
    );
  });
});
