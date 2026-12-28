import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { MAX_MEMBERS } from '../src/sharing/sharing.service';
import { ada, createApp } from './app';

const textUpdate = (text: string) => {
  const doc = new Y.Doc();
  doc.getText('content').insert(0, text);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
};

describe('sharing', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let api: ReturnType<typeof request>;
  type Person = Awaited<ReturnType<typeof signUp>>;
  let owner: Person;
  let bob: Person;
  let eve: Person;
  let note: string;

  async function signUp(name: string) {
    const { body } = await api
      .post('/auth/signup')
      .send({ ...ada, full_name: name, email: `${name}@example.com` })
      .expect(201);
    const call = (
      method: 'get' | 'put' | 'post' | 'patch' | 'delete',
      path: string,
      data?: object,
    ) =>
      api[method](path)
        .set('Authorization', `Bearer ${body.access_token}`)
        .send(data);
    const push = async (id: string, change: object) => {
      const { body } = await call('post', '/sync/push', {
        notes: [{ id, created_at: new Date().toISOString(), ...change }],
      }).expect(200);
      return body.results[0];
    };
    return {
      id: body.user.id as string,
      token: body.access_token as string,
      call,
      write: (id: string, text: string) =>
        push(id, { update: textUpdate(text) }),
      drop: (id: string) => push(id, { deleted: true }),
      changes: async (since = 0) =>
        (await call('get', `/sync/changes?since=${since}`).expect(200)).body,
      read: async (id: string) => {
        const { body } = await call('post', '/sync/pull', {
          notes: [{ id, after: 0 }],
        }).expect(200);
        return body.notes[0].updates.length;
      },
      join: (token: string) => call('post', '/invites/accept', { token }),
    };
  }
  const linkFor = async (role: string) => {
    const { body } = await owner
      .call('put', `/notes/${note}/links/${role}`)
      .expect(200);
    return body.token as string;
  };

  beforeAll(async () => {
    ({ app, db, api } = await createApp());
    await app.listen(0);
  });
  beforeEach(async () => {
    await db.query('TRUNCATE "users" CASCADE');
    [owner, bob, eve] = await Promise.all(['Ada', 'Bob', 'Eve'].map(signUp));
    note = randomUUID();
    await owner.write(note, 'hello');
  });
  afterAll(() => app.close());

  it('lets people in through a link, with its role', async () => {
    const token = await linkFor('editor');
    const { body } = await bob
      .call('post', '/invites/preview', { token })
      .expect(200);
    expect(body).toEqual({
      note_id: note,
      role: 'editor',
      owner_name: 'Ada',
      is_member: false,
    });
    expect(await bob.read(note)).toBe(0);
    expect((await bob.join(token).expect(200)).body).toEqual({ note_id: note });

    expect((await bob.changes()).notes).toMatchObject([
      {
        id: note,
        role: 'editor',
        owner_name: 'Ada',
        is_shared: true,
        is_deleted: false,
      },
    ]);
    expect(await bob.read(note)).toBe(1);
    expect(await bob.write(note, 'hi')).toMatchObject({ status: 'stored' });
    expect(await owner.read(note)).toBe(2);
  });

  it('tells the owner when someone joins', async () => {
    const { cursor, notes } = await owner.changes();
    expect(notes).toMatchObject([{ role: 'owner', is_shared: false }]);
    await bob.join(await linkFor('viewer')).expect(200);
    expect((await owner.changes(cursor)).notes).toMatchObject([
      { id: note, role: 'owner', is_shared: true },
    ]);
  });

  it('lets viewers read but not write or manage', async () => {
    await bob.join(await linkFor('viewer')).expect(200);
    expect(await bob.write(note, 'hi')).toEqual({ id: note, status: 'denied' });
    expect(await owner.read(note)).toBe(1);
    const { body } = await bob
      .call('get', `/notes/${note}/sharing`)
      .expect(200);
    expect(body.links).toEqual([]);
    expect(body.members).toEqual([
      { user_id: owner.id, name: 'Ada', avatar_url: null, role: 'owner' },
      { user_id: bob.id, name: 'Bob', avatar_url: null, role: 'viewer' },
    ]);
    await bob.call('put', `/notes/${note}/links/editor`).expect(403);
    await bob
      .call('patch', `/notes/${note}/members/${bob.id}`, { role: 'editor' })
      .expect(403);
    await bob.call('delete', `/notes/${note}/members/${owner.id}`).expect(403);
  });

  it("keeps everyone's folders and tags to themselves", async () => {
    expect(await eve.write(bob.id, 'mine now')).toEqual({
      id: bob.id,
      status: 'gone',
    });
    expect(await bob.write(bob.id, 'folders')).toMatchObject({ version: 1 });
    expect(await eve.read(bob.id)).toBe(0);
    expect(await eve.drop(bob.id)).toMatchObject({ status: 'gone' });
    expect(await bob.read(bob.id)).toBe(1);

    await bob.call('put', `/notes/${bob.id}/links/viewer`).expect(404);
    await bob
      .call('post', '/sync/push', {
        notes: [
          { id: bob.id, created_at: new Date().toISOString(), deleted: true },
        ],
      })
      .expect(400);
    expect(await bob.read(bob.id)).toBe(1);
  });

  it('shows strangers nothing', async () => {
    await linkFor('editor');
    await eve.call('get', `/notes/${note}/sharing`).expect(404);
    await eve.call('put', `/notes/${note}/links/editor`).expect(404);
    await eve.call('delete', `/notes/${note}/links/editor`).expect(404);
    await eve.call('delete', `/notes/${note}/members/${owner.id}`).expect(404);
    await eve.join('nonsense').expect(404);
    await api.get(`/notes/${note}/sharing`).expect(401);
    await api.post('/invites/accept').send({ token: 'x' }).expect(401);
  });

  it('turns links off, and makes a new one afterwards', async () => {
    const token = await linkFor('editor');
    expect(await linkFor('editor')).toBe(token);
    await owner.call('delete', `/notes/${note}/links/editor`).expect(204);
    await bob.join(token).expect(404);
    await bob.call('post', '/invites/preview', { token }).expect(404);
    expect(await linkFor('editor')).not.toBe(token);
  });

  it('only ever raises a role through a link', async () => {
    const [editor, viewer] = [await linkFor('editor'), await linkFor('viewer')];
    const roleOfBob = async () => (await bob.changes()).notes[0].role;
    await bob.join(viewer).expect(200);
    await bob.join(editor).expect(200);
    expect(await roleOfBob()).toBe('editor');
    await bob.join(viewer).expect(200);
    expect(await roleOfBob()).toBe('editor');
    await owner.join(viewer).expect(200);
    expect((await owner.changes()).notes[0].role).toBe('owner');
  });

  it('keeps an old link from undoing what the owner decided', async () => {
    const path = `/notes/${note}/members/${bob.id}`;
    const old = await linkFor('editor');
    await bob.join(old).expect(200);
    await owner.call('patch', path, { role: 'viewer' }).expect(204);
    await bob.join(old).expect(200);
    expect(await bob.write(note, 'x')).toMatchObject({ status: 'denied' });

    const { cursor } = await bob.changes();
    await owner.call('delete', path).expect(204);
    expect((await bob.changes(cursor)).notes).toMatchObject([
      { id: note, is_deleted: true },
    ]);
    expect(await bob.read(note)).toBe(0);
    expect(await bob.write(note, 'x')).toMatchObject({ status: 'gone' });
    await bob.join(old).expect(403);
    await bob.call('post', '/invites/preview', { token: old }).expect(403);
    await eve.join(old).expect(200);

    await owner.call('delete', `/notes/${note}/links/editor`).expect(204);
    await bob.join(await linkFor('editor')).expect(200);
    expect(await bob.write(note, 'x')).toMatchObject({ status: 'stored' });
  });

  it('lets people leave and come back', async () => {
    const token = await linkFor('editor');
    await bob.join(token).expect(200);
    await bob.drop(note);
    expect((await bob.changes()).notes).toMatchObject([{ is_deleted: true }]);
    expect((await owner.changes()).notes).toMatchObject([
      { is_deleted: false, is_shared: false },
    ]);
    await bob.join(token).expect(200);
    expect((await bob.changes()).notes).toMatchObject([{ is_deleted: false }]);
  });

  it('deletes for everyone when the owner does', async () => {
    const token = await linkFor('editor');
    await bob.join(token).expect(200);
    await owner.drop(note);
    expect((await bob.changes()).notes).toMatchObject([{ is_deleted: true }]);
    expect(await bob.write(note, 'x')).toMatchObject({ status: 'gone' });
    await eve.join(token).expect(404);
    expect(await db.query('SELECT * FROM "note_links"')).toEqual([]);
  });

  it('protects the owner and checks what it is given', async () => {
    const path = `/notes/${note}/members`;
    await owner.call('delete', `${path}/${owner.id}`).expect(403);
    await owner.call('delete', `${path}/${eve.id}`).expect(404);
    await bob.join(await linkFor('viewer')).expect(200);
    await owner
      .call('patch', `${path}/${bob.id}`, { role: 'owner' })
      .expect(400);
    await owner.call('put', `/notes/${note}/links/owner`).expect(400);
    await owner.call('get', '/notes/nonsense/sharing').expect(400);
  });

  it('stops at the most people a note can hold', async () => {
    const token = await linkFor('viewer');
    await db.query(
      `WITH "new" AS (
         INSERT INTO "users" ("email", "full_name")
         SELECT 'guest' || "i" || '@example.com', 'Guest'
         FROM generate_series(1, $2::int) "i" RETURNING "id"
       )
       INSERT INTO "note_members" ("note_id", "user_id", "role")
       SELECT $1, "id", 'viewer' FROM "new"`,
      [note, MAX_MEMBERS - 2],
    );
    const answers = await Promise.all([bob.join(token), eve.join(token)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('handles many people writing in the same notes at once', async () => {
    const second = randomUUID();
    await owner.write(second, 'x');
    await bob.join(await linkFor('editor')).expect(200);
    await eve.join(await linkFor('editor')).expect(200);
    const { body } = await owner
      .call('put', `/notes/${second}/links/editor`)
      .expect(200);
    await bob.join(body.token).expect(200);
    await eve.join(body.token).expect(200);

    const people = [owner, bob, eve];
    const results = await Promise.all(
      Array.from({ length: 45 }, (_, i) =>
        people[i % 3].write(i % 2 ? note : second, 'y'),
      ),
    );
    expect(results.every(({ status }) => status === 'stored')).toBe(true);
    const feeds = await Promise.all(people.map((person) => person.changes()));
    for (const { notes } of feeds) {
      const versions = notes.map(({ version }: { version: number }) => version);
      expect(versions.sort()).toEqual([23, 24]);
    }
  });

  it('cuts someone off live as soon as they are removed', async () => {
    await bob.join(await linkFor('viewer')).expect(200);
    const { port } = app.getHttpServer().address() as AddressInfo;
    const connect = async ({ token }: Person) => {
      const ws = new WebSocket(`ws://localhost:${port}/live`, {
        origin: process.env.FRONTEND_URL,
      });
      const heard: { type: string; peer?: { name: string } }[] = [];
      ws.on('message', (data) => heard.push(JSON.parse(data.toString())));
      await new Promise((done) => ws.once('open', done));
      const send = (message: object) => ws.send(JSON.stringify(message));
      send({ type: 'auth', token });
      send({ type: 'join', note });
      const waitFor = async (type: string) => {
        for (let i = 0; i < 200; i++) {
          const found = heard.find((message) => message.type === type);
          if (found) return found;
          await new Promise((done) => setTimeout(done, 10));
        }
        throw new Error(`No ${type} message`);
      };
      await waitFor('ready');
      return { ws, heard, send, waitFor };
    };
    const theirs = await connect(bob);
    await new Promise((done) => setTimeout(done, 150));
    const mine = await connect(owner);
    expect((await theirs.waitFor('joined')).peer).toMatchObject({
      name: 'Ada',
    });
    await owner.write(note, 'live');
    await theirs.waitFor('change');

    await owner.call('delete', `/notes/${note}/members/${bob.id}`).expect(204);
    await theirs.waitFor('access');
    await mine.waitFor('left');
    theirs.heard.length = 0;
    await owner.write(note, 'secret');
    mine.send({ type: 'cursor', note, cursor: null });
    theirs.send({ type: 'cursor', note, cursor: null });
    await new Promise((done) => setTimeout(done, 200));
    expect(theirs.heard).toEqual([]);
    expect(mine.heard.some(({ type }) => type === 'cursor')).toBe(false);
    mine.ws.close();
    theirs.ws.close();
  });
});
