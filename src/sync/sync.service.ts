import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull, MoreThan } from 'typeorm';
import * as Y from 'yjs';
import { HistoryService } from '../history/history.service';
import { NoteEdit } from '../notes/entities/note-edit.entity';
import { NoteLink } from '../notes/entities/note-link.entity';
import { NoteMember } from '../notes/entities/note-member.entity';
import { NoteUpdate } from '../notes/entities/note-update.entity';
import { Note } from '../notes/entities/note.entity';
import { NotesService } from '../notes/notes.service';
import { User } from '../users/entities/user.entity';
import { ChangesQuery, PushedNote, WantedNote } from './sync.dto';

/** Every so many updates, a note's history is folded into one. */
export const FOLD_EVERY = 200;
/** A reply stops growing past this, and the device asks for the rest. */
const REPLY_BYTES = 4 * 1024 * 1024;
/** Larger updates are not sent along. Devices fetch them instead. */
export const MAX_LIVE_BYTES = 64 * 1024;

export type PushResult =
  | { id: string; status: 'stored'; version: number }
  /** They may only read it. */
  | { id: string; status: 'denied' }
  /** Deleted, or not theirs to open. The device drops its copy. */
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
    private readonly notes: NotesService,
    private readonly history: HistoryService,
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
    const changed = await this.db.getRepository(NoteMember).find({
      where: { userId, changeSeq: MoreThan(since) },
      relations: { note: { owner: true } },
      order: { changeSeq: 'ASC' },
      take: limit,
    });
    const shared = await this.findShared(changed.map(({ noteId }) => noteId));
    return {
      cursor: changed.at(-1)?.changeSeq ?? since,
      has_more: changed.length === limit,
      notes: changed.map(({ note, role, leftAt }) => ({
        id: note.id,
        version: note.version,
        created_at: note.createdAt,
        updated_at: note.updatedAt,
        is_deleted: note.deletedAt !== null || leftAt !== null,
        role,
        owner_name: note.owner.fullName,
        is_shared: shared.has(note.id),
      })),
    };
  }

  /** Notes that do not fit are left out, and the device asks again. */
  async pull(wanted: WantedNote[], userId: string) {
    const notes: { id: string; version: number; updates: string[] }[] = [];
    const memberships = await this.db.getRepository(NoteMember).findBy({
      noteId: In(wanted.map(({ id }) => id)),
      userId,
      leftAt: IsNull(),
    });
    const open = new Set(memberships.map(({ noteId }) => noteId));
    let size = 0;
    for (const { id, after } of wanted) {
      if (size > REPLY_BYTES) break;
      const updates = open.has(id)
        ? await this.db.getRepository(NoteUpdate).find({
            where: { noteId: id, version: MoreThan(after) },
            order: { version: 'ASC' },
          })
        : [];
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
      // The note with a person's own id holds their folders and tags.
      if (id !== userId && (await tx.existsBy(User, { id }))) return 'gone';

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
      const note = await this.notes.lock(tx, id);
      if (!note) return 'gone';
      if (note.version === 0) {
        await tx.insert(NoteMember, { noteId: id, userId, role: 'owner' });
      }
      const role = await this.notes.roleOf(id, userId, tx);
      if (!role) return 'gone';
      if (role === 'viewer') return 'denied';

      const version = note.version + 1;
      await tx.insert(NoteUpdate, { noteId: id, version, data });
      if (version % FOLD_EVERY === 0) await this.fold(tx, id, version);
      await tx.update(Note, id, { version, updatedAt: now });
      if (id !== userId) {
        await this.history.record(tx, id, version, data, userId, now);
      }
      return {
        members: await this.notes.countChange(tx, id),
        change: { version, created_at: note.createdAt, updated_at: now },
      };
    });
    if (typeof stored === 'string') return { id, status: stored };

    const { members, change } = stored;
    this.notes.tell(members, {
      type: 'change',
      note: { id, ...change, is_deleted: false },
      ...(data.length <= MAX_LIVE_BYTES && { update: data.toString('base64') }),
    });
    return { id, status: 'stored', version: change.version };
  }

  /** The owner deletes a note for everyone. Others only leave it. */
  private async delete(id: string, userId: string): Promise<PushResult> {
    if (id === userId) {
      throw new BadRequestException('Folders and tags cannot be deleted');
    }
    const told = await this.db.transaction(async (tx) => {
      const note = await this.notes.lock(tx, id);
      const role = note && (await this.notes.roleOf(id, userId, tx));
      if (!role) return [];
      if (role !== 'owner') {
        return this.notes.removeMember(tx, id, userId, false);
      }
      const now = new Date();
      await tx.delete(NoteUpdate, { noteId: id });
      await tx.delete(NoteEdit, { noteId: id });
      await tx.delete(NoteLink, { noteId: id });
      await tx.update(Note, id, { deletedAt: now, updatedAt: now });
      return this.notes.countChange(tx, id);
    });
    this.notes.tellAccessChanged(told, id);
    return { id, status: 'gone' };
  }

  /** Which of these notes have more than one person in them. */
  private async findShared(ids: string[]) {
    const rows = await this.db
      .getRepository(NoteMember)
      .createQueryBuilder('member')
      .select('member.noteId', 'id')
      .where({ noteId: In(ids), leftAt: IsNull() })
      .groupBy('member.noteId')
      .having('count(*) > 1')
      .getRawMany<{ id: string }>();
    return new Set(rows.map(({ id }) => id));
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
