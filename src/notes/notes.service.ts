import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { Bus, BusMessage } from '../bus/bus';
import { NoteMember, Role } from './entities/note-member.entity';
import { Note } from './entities/note.entity';

/** Who may do what with a note, and telling them when it changes. */
@Injectable()
export class NotesService {
  constructor(
    private readonly db: DataSource,
    private readonly bus: Bus,
  ) {}

  /** Null for strangers and deleted notes alike. */
  async roleOf(
    noteId: string,
    userId: string,
    tx: EntityManager = this.db.manager,
  ): Promise<Role | null> {
    const member = await tx.findOneBy(NoteMember, {
      noteId,
      userId,
      leftAt: IsNull(),
      note: { deletedAt: IsNull() },
    });
    return member?.role ?? null;
  }

  /** Every change to a note or its members starts here, one at a time. */
  async lock(tx: EntityManager, id: string) {
    const note = await tx.findOne(Note, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    return note?.deletedAt ? null : note;
  }

  /** For someone leaving by themselves, or removed by the owner. */
  async removeMember(
    tx: EntityManager,
    noteId: string,
    userId: string,
    byOwner: boolean,
  ) {
    const now = new Date();
    await tx.update(
      NoteMember,
      { noteId, userId },
      { leftAt: now, ...(byOwner && { decidedAt: now }) },
    );
    return this.countChange(tx, noteId, userId);
  }

  /**
   * Gives the change the next number in the feed of every member, and of
   * someone who just left. Returns their ids.
   *
   * The user rows stay locked until the transaction ends, so numbers become
   * visible in order. A device that has seen number 7 has seen them all up to
   * 7. A plain sequence would not promise that. Locking in the order of ids
   * keeps two notes with the same members from waiting for each other.
   */
  async countChange(tx: EntityManager, noteId: string, formerId?: string) {
    const users = await tx.query<{ id: string }[]>(
      `SELECT "u"."id" FROM "users" "u"
       JOIN "note_members" "m" ON "m"."user_id" = "u"."id"
       WHERE "m"."note_id" = $1
         AND ("m"."left_at" IS NULL OR "m"."user_id" = $2)
       ORDER BY "u"."id"
       FOR NO KEY UPDATE OF "u"`,
      [noteId, formerId ?? null],
    );
    const userIds = users.map(({ id }) => id);
    await tx.query(
      `WITH "counted" AS (
         UPDATE "users" SET "change_seq" = "change_seq" + 1
         WHERE "id" = ANY($2::uuid[]) RETURNING "id", "change_seq"
       )
       UPDATE "note_members" "m" SET "change_seq" = "counted"."change_seq"
       FROM "counted"
       WHERE "m"."note_id" = $1 AND "m"."user_id" = "counted"."id"`,
      [noteId, userIds],
    );
    return userIds;
  }

  /** Call this once the change is committed. */
  tell(userIds: string[], message: BusMessage) {
    for (const id of userIds) this.bus.publish(`user:${id}`, message);
  }

  /** Someone came, went or got another role, or the note is gone. */
  tellAccessChanged(userIds: string[], note: string) {
    this.tell(userIds, { type: 'access', note });
  }
}
