import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, MoreThan } from 'typeorm';
import * as Y from 'yjs';
import { Bus } from '../bus/bus';
import { NoteUpdate } from '../notes/entities/note-update.entity';
import { Note } from '../notes/entities/note.entity';
import { ChangesQuery, PushedNote, WantedNote } from './sync.dto';

/** Every so many updates, a note's history is folded into one. */
export const FOLD_EVERY = 200;
/** A reply stops growing past this, and the device asks for the rest. */
const REPLY_BYTES = 4 * 1024 * 1024;
/** Larger updates are not sent along. Devices fetch them instead. */
export const MAX_LIVE_BYTES = 64 * 1024;

export type PushResult =
  | { id: string; status: 'stored'; version: number }
  /** Deleted, or never theirs. The device drops its copy. */
  | { id: string; status: 'gone' };

function decode(update: string) {
  const data = Buffer.from(update, 'base64');
  try {
    // A broken update would stop every device from opening the note.
    Y.decodeUpdate(data);
  } catch {
    throw new BadRequestException('Not a valid update');
  }
  return data;
}

@Injectable()
export class SyncService {
  constructor(
    private readonly db: DataSource,
    private readonly bus: Bus,
  ) {}

  async push(notes: PushedNote[], userId: string): Promise<PushResult[]> {
    const changes = notes.map((note) => ({
      ...note,
      data: note.update === undefined ? null : decode(note.update),
    }));
    const results: PushResult[] = [];
    for (const { id, created_at, data, deleted } of changes) {
      if (deleted) results.push(await this.delete(id, userId));
      else if (data) {
        results.push(await this.store(id, new Date(created_at), data, userId));
      }
    }
    return results;
  }

  async changes({ since, limit }: ChangesQuery, userId: string) {
    const notes = await this.db.getRepository(Note).find({
      where: { ownerId: userId, changeSeq: MoreThan(since) },
      order: { changeSeq: 'ASC' },
      take: limit,
    });
    return {
      cursor: notes.at(-1)?.changeSeq ?? since,
      has_more: notes.length === limit,
      notes: notes.map(({ id, version, createdAt, updatedAt, deletedAt }) => ({
        id,
        version,
        created_at: createdAt,
        updated_at: updatedAt,
        is_deleted: deletedAt !== null,
      })),
    };
  }

  /** Notes that do not fit are left out, and the device asks again. */
  async pull(wanted: WantedNote[], userId: string) {
    const notes: { id: string; version: number; updates: string[] }[] = [];
    let size = 0;
    for (const { id, after } of wanted) {
      if (size > REPLY_BYTES) break;
      const updates = await this.db.getRepository(NoteUpdate).find({
        where: {
          noteId: id,
          version: MoreThan(after),
          note: { ownerId: userId },
        },
        order: { version: 'ASC' },
      });
      notes.push({
        id,
        version: updates.at(-1)?.version ?? after,
        updates: updates.map(({ data }) => data.toString('base64')),
      });
      size += updates.reduce((sum, { data }) => sum + data.length, 0);
    }
    return { notes };
  }

  private async store(
    id: string,
    createdAt: Date,
    data: Buffer,
    userId: string,
  ): Promise<PushResult> {
    const stored = await this.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .createQueryBuilder()
        .insert()
        .into(Note)
        .values({
          id,
          ownerId: userId,
          createdAt: createdAt < now ? createdAt : now,
        })
        .orIgnore()
        .execute();
      const note = await this.lock(tx, id, userId);
      if (!note) return null;

      const version = note.version + 1;
      await tx.insert(NoteUpdate, { noteId: id, version, data });
      if (version % FOLD_EVERY === 0) await this.fold(tx, id, version);
      await tx.update(Note, id, {
        version,
        updatedAt: now,
        changeSeq: await this.nextChange(tx, userId),
      });
      return { version, created_at: note.createdAt, updated_at: now };
    });
    if (!stored) return { id, status: 'gone' };

    this.bus.publish(`user:${userId}`, {
      type: 'change',
      note: { id, ...stored, is_deleted: false },
      ...(data.length <= MAX_LIVE_BYTES && { update: data.toString('base64') }),
    });
    return { id, status: 'stored', version: stored.version };
  }

  private async delete(id: string, userId: string): Promise<PushResult> {
    const wasDeleted = await this.db.transaction(async (tx) => {
      if (!(await this.lock(tx, id, userId))) return false;
      await tx.delete(NoteUpdate, { noteId: id });
      const now = new Date();
      await tx.update(Note, id, {
        deletedAt: now,
        updatedAt: now,
        changeSeq: await this.nextChange(tx, userId),
      });
      return true;
    });
    if (wasDeleted) this.bus.publish(`user:${userId}`, { type: 'resync' });
    return { id, status: 'gone' };
  }

  private async lock(tx: EntityManager, id: string, userId: string) {
    const note = await tx.findOne(Note, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    return note && note.ownerId === userId && !note.deletedAt ? note : null;
  }

  /**
   * Holds the owner's row until the transaction ends, so their changes become
   * visible in number order. A device that has seen number 7 has seen them all
   * up to 7. A plain sequence would not promise that.
   */
  private async nextChange(tx: EntityManager, userId: string) {
    const [rows] = await tx.query<[{ change_seq: string }[], number]>(
      `UPDATE "users" SET "change_seq" = "change_seq" + 1
       WHERE "id" = $1 RETURNING "change_seq"`,
      [userId],
    );
    return Number(rows[0].change_seq);
  }

  private async fold(tx: EntityManager, noteId: string, version: number) {
    const updates = await tx.find(NoteUpdate, {
      where: { noteId },
      order: { version: 'ASC' },
    });
    await tx.delete(NoteUpdate, { noteId });
    await tx.insert(NoteUpdate, {
      noteId,
      version,
      data: Buffer.from(Y.mergeUpdates(updates.map(({ data }) => data))),
    });
  }
}
