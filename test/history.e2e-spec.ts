import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import * as Y from 'yjs';
import { History1798540000000 } from '../src/database/migrations/1798540000000-history';
import { MAX_EDITS } from '../src/history/history.service';
import { ada, createApp } from './app';

interface Edit {
  version: number;
  authors: { id: string; name: string }[];
  update: string;
}

describe('history', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let api: ReturnType<typeof request>;
  type Person = Awaited<ReturnType<typeof signUp>>;
  let owner: Person;
  let bob: Person;
  let note: string;
  let doc: Y.Doc;

  async function signUp(name: string) {
    const { body } = await api
      .post('/auth/signup')
      .send({ ...ada, full_name: name, email: `${name}@example.com` })
      .expect(201);
    const call = (
      method: 'get' | 'put' | 'post',
      path: string,
      data?: object,
    ) =>
      api[method](path)
        .set('Authorization', `Bearer ${body.access_token}`)
        .send(data);
    const push = async (change: object) => {
      const { body } = await call('post', '/sync/push', {
        notes: [{ id: note, created_at: new Date().toISOString(), ...change }],
      }).expect(200);
      return body.results[0];
    };
    return {
      id: body.user.id as string,
      call,
      drop: () => push({ deleted: true }),
      write: (text: string) => {
        const before = Y.encodeStateVector(doc);
        const content = doc.getText('content');
        content.delete(0, content.length);
        content.insert(0, text);
        const update = Buffer.from(Y.encodeStateAsUpdate(doc, before));
        return push({ update: update.toString('base64') });
      },
      edits: async (): Promise<Edit[]> => {
        const { body } = await call('get', `/notes/${note}/history`).expect(
          200,
        );
        return body.edits;
      },
    };
  }

  const invite = async (person: Person, role: string) => {
    const path = `/notes/${note}/links/${role}`;
    const { body } = await owner.call('put', path).expect(200);
    await person
      .call('post', '/invites/accept', { token: body.token })
      .expect(200);
  };
  /** As if everything so far had happened earlier. */
  const wait = (minutes: number) =>
    db.query(
      `UPDATE "note_edits" SET
         "started_at" = "started_at" - make_interval(mins => $1),
         "ended_at" = "ended_at" - make_interval(mins => $1)`,
      [minutes],
    );
  const textsOf = (edits: Edit[]) => {
    const past = new Y.Doc();
    return edits.map(({ update }) => {
      Y.applyUpdate(past, Buffer.from(update, 'base64'));
      return past.getText('content').toString();
    });
  };
  const authorsOf = (edits: Edit[]) =>
    edits.map(({ authors }) => authors.map(({ name }) => name).join());

  beforeAll(async () => {
    ({ app, db, api } = await createApp());
  });
  beforeEach(async () => {
    await db.query('TRUNCATE "users" CASCADE');
    note = randomUUID();
    doc = new Y.Doc();
    owner = await signUp('Ada');
    bob = await signUp('Bob');
  });
  afterAll(() => app.close());

  it('joins what someone writes in one go', async () => {
    await owner.write('one');
    await wait(4);
    await owner.write('one two');
    await wait(6);
    await owner.write('one two three');
    const edits = await owner.edits();
    expect(textsOf(edits)).toEqual(['one two', 'one two three']);
    expect(edits.map(({ version }) => version)).toEqual([2, 3]);
    expect(authorsOf(edits)).toEqual(['Ada', 'Ada']);
  });

  it('keeps people apart, unless they write together', async () => {
    await owner.write('ada');
    await invite(bob, 'editor');
    await wait(2);
    await bob.write('bob');
    await owner.write('both');
    await wait(4);
    await bob.write('both again');
    const edits = await bob.edits();
    expect(textsOf(edits)).toEqual(['ada', 'both again']);
    expect(authorsOf(edits)).toEqual(['Ada', 'Bob,Ada']);
  });

  it('starts over after an hour, and when asked to', async () => {
    await owner.write('one');
    await db.query(
      `UPDATE "note_edits" SET "started_at" = now() - interval '61 minutes'`,
    );
    await owner.write('two');
    await owner.call('post', `/notes/${note}/history/close`).expect(204);
    await owner.write('three');
    expect(textsOf(await owner.edits())).toEqual(['one', 'two', 'three']);
  });

  it('is for people who can write', async () => {
    await owner.write('secret');
    const path = `/notes/${note}/history`;
    await bob.call('get', path).expect(404);
    await bob.call('post', `${path}/close`).expect(404);
    await invite(bob, 'viewer');
    await bob.call('get', path).expect(403);
    await bob.call('post', `${path}/close`).expect(403);
    await api.get(path).expect(401);
  });

  it('joins the oldest edits when there are too many', async () => {
    for (let i = 1; i <= MAX_EDITS + 3; i++) {
      await owner.write(`text ${i}`);
      await wait(10);
    }
    const edits = await owner.edits();
    expect(edits).toHaveLength(MAX_EDITS);
    const texts = textsOf(edits);
    expect(texts[0]).toBe('text 4');
    expect(texts.at(-1)).toBe(`text ${MAX_EDITS + 3}`);
  });

  it('goes with the note, and leaves folders and tags out', async () => {
    await owner.write('gone soon');
    await owner.drop();
    note = owner.id;
    await owner.write('folders');
    expect(await db.query('SELECT * FROM "note_edits"')).toEqual([]);
  });

  it('starts with one edit for notes from before', async () => {
    await owner.write('old');
    await wait(10);
    await owner.write('older');
    const migration = new History1798540000000();
    const runner = db.createQueryRunner();
    await migration.down(runner);
    await migration.up(runner);
    await runner.release();
    await owner.write('new');
    const edits = await owner.edits();
    expect(textsOf(edits)).toEqual(['older', 'new']);
    expect(authorsOf(edits)).toEqual(['Ada', 'Ada']);
  });
});
