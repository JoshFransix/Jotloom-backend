import { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { CloseCode } from '../src/live/live-socket';
import { MAX_LIVE_BYTES } from '../src/sync/sync.service';
import { ada, createApp } from './app';

interface Message {
  type: string;
  note?: unknown;
  peer?: unknown;
  update?: string;
}

class Tab {
  readonly messages: Message[] = [];
  readonly closed: Promise<number>;
  private readonly ws: WebSocket;

  constructor(app: NestExpressApplication, origin = process.env.FRONTEND_URL) {
    const { port } = app.getHttpServer().address() as AddressInfo;
    this.ws = new WebSocket(`ws://localhost:${port}/live`, { origin });
    this.ws.on('message', (data) =>
      this.messages.push(JSON.parse(data.toString())),
    );
    this.closed = new Promise((done, fail) => {
      this.ws.on('close', done);
      this.ws.on('error', fail);
    });
    this.closed.catch(() => {});
  }

  async send(message: object | string) {
    if (this.ws.readyState === WebSocket.CONNECTING) {
      await new Promise((done) => this.ws.once('open', done));
    }
    this.ws.send(
      typeof message === 'string' ? message : JSON.stringify(message),
    );
  }

  async next(type: string): Promise<Message> {
    for (let i = 0; i < 200; i++) {
      const index = this.messages.findIndex((m) => m.type === type);
      if (index >= 0) return this.messages.splice(index, 1)[0];
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error(`No ${type} message`);
  }

  close() {
    this.ws.close();
    return this.closed;
  }
}

/** Long enough for a message that should not come. */
const quietTime = () => new Promise((done) => setTimeout(done, 150));

const textUpdate = (text: string) => {
  const doc = new Y.Doc();
  doc.getText('content').insert(0, text);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
};

describe('live', () => {
  let app: NestExpressApplication;
  let otherInstance: NestExpressApplication;
  let db: DataSource;
  let api: ReturnType<typeof request>;
  let me: { id: string; token: string };
  let bob: { id: string; token: string };
  const tabs: Tab[] = [];

  async function signUp(email: string) {
    const { body } = await api
      .post('/auth/signup')
      .send({ ...ada, email })
      .expect(201);
    return { id: body.user.id, token: body.access_token };
  }
  const push = async (token: string, note: object) => {
    const { body } = await api
      .post('/sync/push')
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: [{ created_at: new Date().toISOString(), ...note }] })
      .expect(200);
    return body.results[0];
  };
  const connect = (instance = app, origin?: string) => {
    const tab = new Tab(instance, origin);
    tabs.push(tab);
    return tab;
  };
  async function logIn(token: string, instance = app) {
    const tab = connect(instance);
    await tab.send({ type: 'auth', token });
    await tab.next('ready');
    return tab;
  }

  beforeAll(async () => {
    ({ app, db, api } = await createApp());
    ({ app: otherInstance } = await createApp());
    await Promise.all([app.listen(0), otherInstance.listen(0)]);
  });
  beforeEach(async () => {
    await db.query('TRUNCATE "users" CASCADE');
    me = await signUp('ada@example.com');
    bob = await signUp('bob@example.com');
  });
  afterEach(() => Promise.all(tabs.splice(0).map((tab) => tab.close())));
  afterAll(() => Promise.all([app.close(), otherInstance.close()]));

  it('sends a change to every device of the owner, on any instance', async () => {
    const here = await logIn(me.token);
    const elsewhere = await logIn(me.token, otherInstance);
    const stranger = await logIn(bob.token);
    const id = randomUUID();
    const update = textUpdate('h\u00e9llo \u{1F600}');
    await push(me.token, { id, update });
    for (const tab of [here, elsewhere]) {
      expect(await tab.next('change')).toMatchObject({
        note: { id, version: 1, is_deleted: false },
        update,
      });
    }
    await quietTime();
    expect(stranger.messages).toEqual([]);
  });

  it('asks devices to sync after a deletion and leaves out big updates', async () => {
    const tab = await logIn(me.token);
    const id = randomUUID();
    await push(me.token, {
      id,
      update: textUpdate('x'.repeat(MAX_LIVE_BYTES)),
    });
    const change = await tab.next('change');
    expect(change.note).toMatchObject({ version: 1 });
    expect(change.update).toBeUndefined();
    await push(me.token, { id, deleted: true });
    expect(await tab.next('access')).toMatchObject({ note: id });
  });

  it('shares cursors with whoever has the note open', async () => {
    const id = randomUUID();
    await push(me.token, { id, update: textUpdate('x') });
    const [first, second, idle] = await Promise.all([
      logIn(me.token),
      logIn(me.token, otherInstance),
      logIn(me.token),
    ]);
    await first.send({ type: 'join', note: id });
    await quietTime();
    await second.send({ type: 'join', note: id });
    const { peer } = await first.next('joined');
    expect(peer).toEqual({
      id: expect.any(String),
      user_id: me.id,
      name: ada.full_name,
    });

    const cursor = { start: 1, end: 2 };
    await second.send({ type: 'cursor', note: id, cursor });
    expect(await first.next('cursor')).toEqual({
      type: 'cursor',
      note: id,
      peer,
      cursor,
    });
    await second.close();
    expect((await first.next('left')).peer).toEqual(peer);
    expect(second.messages).toEqual([]);
    expect(idle.messages).toEqual([]);
  });

  it('keeps strangers out of a note', async () => {
    const id = randomUUID();
    await push(me.token, { id, update: textUpdate('x') });
    const mine = await logIn(me.token);
    const stranger = await logIn(bob.token);
    await mine.send({ type: 'join', note: id });
    await stranger.send({ type: 'join', note: id });
    await stranger.send({ type: 'cursor', note: id, cursor: null });
    await quietTime();
    await mine.send({ type: 'cursor', note: id, cursor: null });
    await quietTime();
    expect(mine.messages).toEqual([]);
    expect(stranger.messages).toEqual([]);
  });

  it('closes when the token is wrong, missing or has run out', async () => {
    const wrong = connect();
    await wrong.send({ type: 'auth', token: 'nonsense' });
    expect(await wrong.closed).toBe(CloseCode.loginNeeded);

    const missing = connect();
    await missing.send({ type: 'join', note: randomUUID() });
    expect(await missing.closed).toBe(CloseCode.loginNeeded);

    const short = app
      .get(JwtService, { strict: false })
      .sign({ sub: me.id }, { expiresIn: '1s' });
    const tab = await logIn(short);
    expect(await tab.closed).toBe(CloseCode.loginNeeded);
  });

  it('closes on nonsense and floods', async () => {
    const nonsense = await logIn(me.token);
    await nonsense.send('not json');
    expect(await nonsense.closed).toBe(CloseCode.misbehaving);

    const flood = await logIn(me.token);
    for (let i = 0; i < 120; i++) {
      await flood.send({ type: 'leave', note: randomUUID() });
    }
    expect(await flood.closed).toBe(CloseCode.misbehaving);
  });

  it('only accepts the site itself', async () => {
    const tab = connect(app, 'https://elsewhere.example');
    await expect(tab.closed).rejects.toThrow('403');
    tabs.pop();
  });

  it('lets the server stop while tabs are connected', async () => {
    const { app: third } = await createApp();
    await third.listen(0);
    const { token } = await signUp('eve@example.com');
    const tab = await logIn(token, third);
    await third.close();
    expect(await tab.closed).toBe(CloseCode.goingAway);
  });
});
