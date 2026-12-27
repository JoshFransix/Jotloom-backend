import { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import * as Y from 'yjs';
import { FOLD_EVERY } from '../src/sync/sync.service';
import { ada, createApp } from './app';

/** A device as the server sees it. */
class Device {
  readonly doc = new Y.Doc();
  private updates: Uint8Array[] = [];

  constructor() {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'server') this.updates.push(update);
    });
  }

  get text() {
    return this.doc.getText('content').toString();
  }

  write(text: string) {
    this.doc.getText('content').insert(this.text.length, text);
    const update = Y.mergeUpdates(this.updates);
    this.updates = [];
    return Buffer.from(update).toString('base64');
  }

  receive(updates: string[]) {
    for (const update of updates) {
      Y.applyUpdate(this.doc, Buffer.from(update, 'base64'), 'server');
    }
  }
}

describe('sync', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let api: ReturnType<typeof request>;
  type Person = Awaited<ReturnType<typeof signUp>>;
  let me: Person;
  let bob: Person;

  async function signUp(email: string) {
    const { body } = await api
      .post('/auth/signup')
      .send({ ...ada, email })
      .expect(201);
    const auth = ['Authorization', `Bearer ${body.access_token}`] as const;
    const push = (notes: object[]) =>
      api
        .post('/sync/push')
        .set(...auth)
        .send({
          notes: notes.map((note) => ({
            created_at: new Date().toISOString(),
            ...note,
          })),
        });
    return {
      push,
      store: async (id: string, update: string) => {
        const { body } = await push([{ id, update }]).expect(200);
        return body.results[0];
      },
      changes: async (since = 0, limit?: number) => {
        const { body } = await api
          .get('/sync/changes')
          .query({ since, limit })
          .set(...auth)
          .expect(200);
        return body;
      },
      pull: async (id: string, after = 0) => {
        const { body } = await api
          .post('/sync/pull')
          .set(...auth)
          .send({ notes: [{ id, after }] })
          .expect(200);
        return body.notes[0];
      },
    };
  }

  beforeAll(async () => {
    ({ app, db, api } = await createApp());
  });
  beforeEach(async () => {
    await db.query('TRUNCATE "users" CASCADE');
    me = await signUp('ada@example.com');
    bob = await signUp('bob@example.com');
  });
  afterAll(() => app.close());

  it('merges two devices that were offline at the same time', async () => {
    const id = randomUUID();
    const phone = new Device();
    const laptop = new Device();
    await me.store(id, phone.write('milk'));
    laptop.receive((await me.pull(id)).updates);

    await me.store(id, phone.write(', eggs'));
    await me.store(id, laptop.write(', bread'));
    const { updates, version } = await me.pull(id, 1);
    expect(version).toBe(3);
    phone.receive(updates);
    laptop.receive(updates);
    expect(phone.text).toBe(laptop.text);
    expect(phone.text).toContain('eggs');
    expect(phone.text).toContain('bread');
  });

  it('only reports what changed since last time', async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const device = new Device();
    await me.store(first, device.write('a'));
    const { cursor } = await me.changes();
    expect((await me.changes(cursor)).notes).toEqual([]);

    await me.store(second, new Device().write('b'));
    await me.store(first, device.write('c'));
    const { notes } = await me.changes(cursor);
    expect(notes.map((n: { id: string }) => n.id)).toEqual([second, first]);
  });

  it('pages through many changes', async () => {
    const ids = Array.from({ length: 5 }, () => randomUUID());
    await me
      .push(ids.map((id) => ({ id, update: new Device().write('x') })))
      .expect(200);
    const seen: string[] = [];
    let cursor = 0;
    let more = true;
    while (more) {
      const page = await me.changes(cursor, 2);
      seen.push(...page.notes.map((n: { id: string }) => n.id));
      ({ cursor, has_more: more } = page);
    }
    expect(seen).toEqual(ids);
  });

  it('survives the same push arriving twice', async () => {
    const id = randomUUID();
    const update = new Device().write('once');
    await me.store(id, update);
    await me.store(id, update);
    const copy = new Device();
    copy.receive((await me.pull(id)).updates);
    expect(copy.text).toBe('once');
  });

  it('numbers simultaneous pushes without gaps or repeats', async () => {
    const id = randomUUID();
    const count = 25;
    const results = await Promise.all([
      ...Array.from({ length: count }, () =>
        me.store(id, new Device().write('x')),
      ),
      ...Array.from({ length: count }, () =>
        me.store(randomUUID(), new Device().write('y')),
      ),
    ]);
    const versions = results.slice(0, count).map(({ version }) => version);
    expect(versions.sort((a, b) => a - b)).toEqual(
      Array.from({ length: count }, (_, i) => i + 1),
    );
    const { cursor, notes } = await me.changes();
    expect(cursor).toBe(2 * count);
    expect(notes).toHaveLength(count + 1);
  });

  it('never lets a device skip a change that commits late', async () => {
    const slow = db.createQueryRunner();
    await slow.startTransaction();
    await slow.query(
      `UPDATE "users" SET "change_seq" = "change_seq" + 1 WHERE "email" = $1`,
      ['ada@example.com'],
    );
    let isStored = false;
    const store = me
      .store(randomUUID(), new Device().write('x'))
      .then(() => (isStored = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(isStored).toBe(false);
    expect((await me.changes()).notes).toEqual([]);
    await slow.commitTransaction();
    await slow.release();
    await store;
    expect((await me.changes()).cursor).toBe(2);
  });

  it('folds a long history and still serves old devices', async () => {
    const id = randomUUID();
    const device = new Device();
    const old = new Device();
    await me.store(id, device.write('0'));
    old.receive((await me.pull(id)).updates);
    for (let i = 1; i < FOLD_EVERY; i++) await me.store(id, device.write('x'));

    const [{ count }] = await db.query('SELECT count(*) FROM "note_updates"');
    expect(count).toBe('1');
    const { updates, version } = await me.pull(id, 1);
    expect(version).toBe(FOLD_EVERY);
    old.receive(updates);
    expect(old.text).toBe(device.text);
    expect(await me.store(id, device.write('y'))).toMatchObject({
      version: FOLD_EVERY + 1,
    });
  }, 30_000);

  it('deletes for good, even when another device is still writing', async () => {
    const id = randomUUID();
    const device = new Device();
    await me.store(id, device.write('secret'));
    const { cursor } = await me.changes();
    await me.push([{ id, deleted: true }]).expect(200);
    expect(await me.store(id, device.write('!'))).toEqual({
      id,
      status: 'gone',
    });
    const { notes } = await me.changes(cursor);
    expect(notes).toMatchObject([{ id, is_deleted: true }]);
    expect((await me.pull(id)).updates).toEqual([]);
    expect(await db.query('SELECT * FROM "note_updates"')).toEqual([]);
  });

  it('keeps people away from notes that are not theirs', async () => {
    const id = randomUUID();
    await me.store(id, new Device().write('private'));
    expect((await bob.pull(id)).updates).toEqual([]);
    expect((await bob.changes()).notes).toEqual([]);
    expect(await bob.store(id, new Device().write('hi'))).toEqual({
      id,
      status: 'gone',
    });
    await bob.push([{ id, deleted: true }]).expect(200);
    expect((await me.pull(id)).updates).toHaveLength(1);
    await api.get('/sync/changes').expect(401);
  });

  it('refuses updates that would break the note', async () => {
    const id = randomUUID();
    const nonsense = Buffer.from('not a yjs update').toString('base64');
    await me.push([{ id, update: nonsense }]).expect(400);
    await me.push([{ id, update: '%%%' }]).expect(400);
    await me.push([{ id: 'x', update: '' }]).expect(400);
    expect((await me.changes()).notes).toEqual([]);
  });

  it('accepts a big note', async () => {
    const result = await me.store(
      randomUUID(),
      new Device().write('long '.repeat(300_000)),
    );
    expect(result.status).toBe('stored');
  });
});
