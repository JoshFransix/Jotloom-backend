import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { NoteLink } from '../notes/entities/note-link.entity';
import {
  InvitedRole,
  NoteMember,
  Role,
} from '../notes/entities/note-member.entity';
import { NotesService } from '../notes/notes.service';

export const MAX_MEMBERS = 50;

const linkGone = () => new NotFoundException('This link no longer works');

@Injectable()
export class SharingService {
  constructor(
    private readonly db: DataSource,
    private readonly notes: NotesService,
  ) {}

  /** Links are for the owner only. */
  async overview(noteId: string, userId: string) {
    const role = await this.notes.roleOf(noteId, userId);
    if (!role) throw new NotFoundException('Note not found');

    const [members, links] = await Promise.all([
      this.db.getRepository(NoteMember).find({
        where: { noteId, leftAt: IsNull() },
        relations: { user: true },
        order: { createdAt: 'ASC' },
      }),
      role === 'owner'
        ? this.db.getRepository(NoteLink).findBy({ noteId })
        : [],
    ]);
    return {
      role,
      members: members.map(({ user, role }) => ({
        user_id: user.id,
        name: user.fullName,
        avatar_url: user.avatarUrl,
        role,
      })),
      links: links.map(({ role, token }) => ({ role, token })),
    };
  }

  turnOnLink(noteId: string, userId: string, role: InvitedRole) {
    return this.asOwner(noteId, userId, async (tx) => {
      const existing = await tx.findOneBy(NoteLink, { noteId, role });
      if (existing) return { role, token: existing.token };
      const token = randomBytes(24).toString('base64url');
      await tx.insert(NoteLink, { noteId, role, token, createdAt: new Date() });
      return { role, token };
    });
  }

  async turnOffLink(noteId: string, userId: string, role: InvitedRole) {
    await this.asOwner(noteId, userId, (tx) =>
      tx.delete(NoteLink, { noteId, role }),
    );
  }

  async setRole(
    noteId: string,
    userId: string,
    memberId: string,
    role: InvitedRole,
  ) {
    const told = await this.asOwner(noteId, userId, async (tx) => {
      await this.findInvited(tx, noteId, memberId);
      await tx.update(
        NoteMember,
        { noteId, userId: memberId },
        { role, decidedAt: new Date() },
      );
      return this.notes.countChange(tx, noteId);
    });
    this.notes.tellAccessChanged(told, noteId);
  }

  async remove(noteId: string, userId: string, memberId: string) {
    const told = await this.asOwner(noteId, userId, async (tx) => {
      await this.findInvited(tx, noteId, memberId);
      return this.notes.removeMember(tx, noteId, memberId, true);
    });
    this.notes.tellAccessChanged(told, noteId);
  }

  async preview(token: string, userId: string) {
    const link = await this.db.getRepository(NoteLink).findOne({
      where: { token, note: { deletedAt: IsNull() } },
      relations: { note: { owner: true } },
    });
    if (!link) throw linkGone();
    const { note, noteId } = link;
    const member = await this.db
      .getRepository(NoteMember)
      .findOneBy({ noteId, userId });
    return {
      note_id: noteId,
      role: this.roleThrough(link, member),
      owner_name: note.owner.fullName,
      is_member: !!member && !member.leftAt,
    };
  }

  async accept(token: string, userId: string) {
    const found = await this.db.getRepository(NoteLink).findOneBy({ token });
    if (!found) throw linkGone();
    const { noteId } = found;

    const told = await this.db.transaction(async (tx) => {
      const note = await this.notes.lock(tx, noteId);
      // It may have been turned off while this waited for the lock.
      const link = note && (await tx.findOneBy(NoteLink, { token }));
      if (!link) throw linkGone();

      const member = await tx.findOneBy(NoteMember, { noteId, userId });
      const role = this.roleThrough(link, member);
      if (member && !member.leftAt && member.role === role) return [];
      if (!member || member.leftAt) await this.checkRoom(tx, noteId);

      await tx.save(NoteMember, { noteId, userId, role, leftAt: null });
      return this.notes.countChange(tx, noteId);
    });
    this.notes.tellAccessChanged(told, noteId);
    return { note_id: noteId };
  }

  /** A link can give more access, never less. */
  private roleThrough(link: NoteLink, member: NoteMember | null): Role {
    if (!member) return link.role;
    const { role, leftAt, decidedAt } = member;
    if (decidedAt && link.createdAt <= decidedAt) {
      if (leftAt && decidedAt >= leftAt) {
        throw new ForbiddenException('The owner removed you from this note');
      }
      return role;
    }
    return leftAt || role === 'viewer' ? link.role : role;
  }

  private async checkRoom(tx: EntityManager, noteId: string) {
    const count = await tx.countBy(NoteMember, { noteId, leftAt: IsNull() });
    if (count >= MAX_MEMBERS) {
      throw new ConflictException('This note has no room for more people');
    }
  }

  private async findInvited(tx: EntityManager, noteId: string, userId: string) {
    const role = await this.notes.roleOf(noteId, userId, tx);
    if (!role) throw new NotFoundException('They are not in this note');
    if (role === 'owner') {
      throw new ForbiddenException('The owner always keeps access');
    }
  }

  private asOwner<T>(
    noteId: string,
    userId: string,
    task: (tx: EntityManager) => Promise<T>,
  ) {
    // Folders and tags are stored like a note, but stay private.
    if (noteId === userId) throw new NotFoundException('Note not found');
    return this.db.transaction(async (tx) => {
      const note = await this.notes.lock(tx, noteId);
      const role = note && (await this.notes.roleOf(noteId, userId, tx));
      if (!role) throw new NotFoundException('Note not found');
      if (role !== 'owner') {
        throw new ForbiddenException('Only the owner can change this');
      }
      return task(tx);
    });
  }
}
