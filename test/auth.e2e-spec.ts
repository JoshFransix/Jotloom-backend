import { NestExpressApplication } from '@nestjs/platform-express';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { ada, cookieFrom, createApp } from './app';

const SESSION = 'jotloom_session';

describe('auth', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let api: ReturnType<typeof request>;

  beforeAll(async () => {
    ({ app, db, api } = await createApp());
  });
  beforeEach(() => db.query('TRUNCATE "users" CASCADE'));
  afterAll(() => app.close());

  const signUp = () => api.post('/auth/signup').send(ada).expect(201);
  const refresh = (cookie: string) =>
    api.post('/auth/refresh').set('Cookie', cookie);

  it('keeps the migrations in step with the entities', async () => {
    const { upQueries } = await db.driver.createSchemaBuilder().log();
    expect(upQueries.map(({ query }) => query)).toEqual([]);
  });

  it('signs up without leaking the password or the session', async () => {
    const response = await signUp();
    expect(response.body.user).toEqual({
      id: expect.any(String),
      email: ada.email,
      full_name: ada.full_name,
      avatar_url: null,
    });
    expect(JSON.stringify(response.body)).not.toContain('argon2');
    const [cookie] = response.headers['set-cookie'] as unknown as string[];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
  });

  it('treats emails as the same whatever the case', async () => {
    await signUp();
    await api
      .post('/auth/signup')
      .send({ ...ada, email: 'ADA@example.com' })
      .expect(409);
    await api
      .post('/auth/login')
      .send({ email: ' Ada@Example.com ', password: ada.password })
      .expect(200);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await signUp();
    const wrong = await api
      .post('/auth/login')
      .send({ email: ada.email, password: 'nope' })
      .expect(401);
    const unknown = await api
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: 'nope' })
      .expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('protects the profile', async () => {
    const { body } = await signUp();
    await api.get('/auth/me').expect(401);
    await api.get('/auth/me').set('Authorization', 'Bearer nope').expect(401);
    const { body: me } = await api
      .get('/auth/me')
      .set('Authorization', `Bearer ${body.access_token}`)
      .expect(200);
    expect(me.email).toBe(ada.email);
    await api
      .get(`/users/${body.user.id}`)
      .set('Authorization', `Bearer ${body.access_token}`)
      .expect(404);
  });

  it('changes the session token on every refresh', async () => {
    const first = cookieFrom(await signUp(), SESSION);
    const response = await refresh(first).expect(200);
    expect(response.body.access_token).toEqual(expect.any(String));
    expect(cookieFrom(response, SESSION)).not.toBe(first);
  });

  it('accepts the last token again when the reply was lost', async () => {
    const first = cookieFrom(await signUp(), SESSION);
    await refresh(first).expect(200);
    const retry = await refresh(first).expect(200);
    await refresh(cookieFrom(retry, SESSION)).expect(200);
  });

  it('ends the session when an old token comes back later', async () => {
    const first = cookieFrom(await signUp(), SESSION);
    const second = cookieFrom(await refresh(first), SESSION);
    await db.query(
      `UPDATE "sessions" SET "rotated_at" = now() - interval '2 minutes'`,
    );
    await refresh(first).expect(401);
    await refresh(second).expect(401);
  });

  it('refuses expired, missing and invented tokens', async () => {
    const cookie = cookieFrom(await signUp(), SESSION);
    await db.query(`UPDATE "sessions" SET "expires_at" = now()`);
    await refresh(cookie).expect(401);
    await api.post('/auth/refresh').expect(401);
    await refresh(`${SESSION}=nonsense`).expect(401);
  });

  it('logs out for good', async () => {
    const cookie = cookieFrom(await signUp(), SESSION);
    await api.post('/auth/logout').set('Cookie', cookie).expect(204);
    await refresh(cookie).expect(401);
  });

  describe('google', () => {
    const claims = {
      aud: 'test-client',
      sub: 'google-1',
      email: 'Grace@example.com',
      email_verified: true,
      name: 'Grace Hopper',
    };
    let google: jest.SpyInstance;

    beforeEach(() => {
      google = jest.spyOn(globalThis, 'fetch');
    });
    afterEach(() => google.mockRestore());

    const answer = (token: object) =>
      google.mockResolvedValue(
        Response.json({
          id_token: `x.${Buffer.from(JSON.stringify(token)).toString('base64url')}.x`,
        }),
      );

    async function signIn(state?: string) {
      const start = await api.get('/auth/google').expect(302);
      const sent = new URL(start.headers.location).searchParams;
      return api
        .get('/auth/google/callback')
        .query({ code: 'abc', state: state ?? sent.get('state') })
        .set('Cookie', cookieFrom(start, 'jotloom_google'))
        .expect(302);
    }

    it('creates one account and never puts a token in the address', async () => {
      answer(claims);
      const response = await signIn();
      expect(response.headers.location).toBe(
        'http://localhost:9000/auth/callback',
      );
      const { body } = await refresh(cookieFrom(response, SESSION)).expect(200);
      expect(body.user.email).toBe('grace@example.com');

      answer({ ...claims, email: 'new-address@example.com' });
      await signIn();
      const [{ count }] = await db.query('SELECT count(*) FROM "users"');
      expect(count).toBe('1');
    });

    it('does not take over an account that has a password', async () => {
      await signUp();
      answer({ ...claims, email: ada.email });
      const response = await signIn();
      expect(response.headers.location).toContain('error=email_taken');
      expect(cookieFrom(response, SESSION)).toBe('');
      await api.post('/auth/login').send(ada).expect(200);
    });

    it('refuses a forged state and an unverified email', async () => {
      answer(claims);
      const forged = await signIn('forged');
      expect(forged.headers.location).toContain('error=google_failed');
      expect(google).not.toHaveBeenCalled();

      answer({ ...claims, email_verified: false });
      const unverified = await signIn();
      expect(unverified.headers.location).toContain('error=google_failed');
    });
  });
});

describe('rate limit', () => {
  it('slows down password guessing', async () => {
    const { app, api } = await createApp({ throttle: true });
    const guess = () =>
      api.post('/auth/login').send({ email: ada.email, password: 'nope' });
    for (let i = 0; i < 10; i++) await guess().expect(401);
    await guess().expect(429);
    await app.close();
  });
});
