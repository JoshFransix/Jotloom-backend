import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import * as Y from 'yjs';
import { NoteEdit } from '../notes/entities/note-edit.entity';
import { NotesService } from '../notes/notes.service';
import { User } from '../users/entities/user.entity';

const MINUTE = 60_000;
/** Someone who pauses for longer than this starts a new edit. */
const PAUSE_MS = 5 * MINUTE;
/** People who write closer together than this are writing together. */
const TOGETHER_MS = MINUTE;
const LONGEST_MS = 60 * MINUTE;
/** Every addition rewrites the whole edit, so it should not get too big. */
const MAX_EDIT_BYTES = 128 * 1024;
export const MAX_EDITS = 100;

const merge = (...updates: Buffer[]) => Buffer.from(Y.mergeUpdates(updates));

@Injectable()
export class HistoryService {
  constructor(
    private readonly db: DataSource,
    private readonly notes: NotesService,
  ) {}

  /** Needs the lock on the note. */
  async record(
    tx: EntityManager,
    noteId: string,
    version: number,
    data: Buffer,
    authorId: string,
    now: Date,
  ) {
    const last = await this.lastEdit(tx, noteId);
    if (last && this.continues(last, authorId, now)) {
      const { firstVersion, authorIds } = last;
      await tx.update(
        NoteEdit,
        { noteId, firstVersion },
        {
          lastVersion: version,
          endedAt: now,
          authorIds: [...new Set([...authorIds, authorId])],
          data: merge(last.data, data),
        },
      );
      return;
    }
    await tx.insert(NoteEdit, {
      noteId,
      firstVersion: version,
      lastVersion: version,
      authorIds: [authorId],
      startedAt: now,
      endedAt: now,
      data,
    });
    await this.joinOldest(tx, noteId);
  }

  /** From the first edit on. Applied in that order, they give every version. */
  async list(noteId: string, userId: string) {
    await this.checkAccess(noteId, userId);
    const edits = await this.db.getRepository(NoteEdit).find({
      where: { noteId },
      order: { firstVersion: 'ASC' },
    });
    const users = await this.db.getRepository(User).findBy({
      id: In([...new Set(edits.flatMap(({ authorIds }) => authorIds))]),
    });
    const names = new Map(users.map(({ id, fullName }) => [id, fullName]));
    return {
      edits: edits.map(({ lastVersion, authorIds, endedAt, data }) => ({
        version: lastVersion,
        ended_at: endedAt,
        authors: authorIds.map((id) => ({ id, name: names.get(id) ?? '' })),
        update: data.toString('base64'),
      })),
    };
  }

  /** Keeps what is there now apart from what comes next. */
  async close(noteId: string, userId: string) {
    await this.db.transaction(async (tx) => {
      await this.notes.lock(tx, noteId);
      await this.checkAccess(noteId, userId, tx);
      const last = await this.lastEdit(tx, noteId);
      if (!last) return;
      const { firstVersion } = last;
      await tx.update(NoteEdit, { noteId, firstVersion }, { isClosed: true });
    });
  }

  /** Not for viewers, because it also has what was deleted. */
  private async checkAccess(
    noteId: string,
    userId: string,
    tx?: EntityManager,
  ) {
    const role = await this.notes.roleOf(noteId, userId, tx);
    if (!role) throw new NotFoundException('Note not found');
    if (role === 'viewer') {
      throw new ForbiddenException('Only people who can edit see the history');
    }
  }

  private lastEdit(tx: EntityManager, noteId: string) {
    return tx.findOne(NoteEdit, {
      where: { noteId },
      order: { firstVersion: 'DESC' },
    });
  }

  private continues(last: NoteEdit, authorId: string, now: Date) {
    const pause = now.getTime() - last.endedAt.getTime();
    const isTheirs = last.authorIds.includes(authorId);
    return (
      !last.isClosed &&
      pause < (isTheirs ? PAUSE_MS : TOGETHER_MS) &&
      now.getTime() - last.startedAt.getTime() < LONGEST_MS &&
      last.data.length < MAX_EDIT_BYTES
    );
  }

  private async joinOldest(tx: EntityManager, noteId: string) {
    if ((await tx.countBy(NoteEdit, { noteId })) <= MAX_EDITS) return;
    const [first, second] = await tx.find(NoteEdit, {
      where: { noteId },
      order: { firstVersion: 'ASC' },
      take: 2,
    });
    await tx.delete(NoteEdit, { noteId, firstVersion: second.firstVersion });
    await tx.update(
      NoteEdit,
      { noteId, firstVersion: first.firstVersion },
      {
        lastVersion: second.lastVersion,
        endedAt: second.endedAt,
        authorIds: [...new Set([...first.authorIds, ...second.authorIds])],
        data: merge(first.data, second.data),
      },
    );
  }
}
