import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { bigintAsNumber } from '../../database/transformers';
import { User } from '../../users/entities/user.entity';
import { Note } from './note.entity';

export const INVITED_ROLES = ['editor', 'viewer'] as const;
export type InvitedRole = (typeof INVITED_ROLES)[number];
export type Role = 'owner' | InvitedRole;

/** Stays after someone leaves, so their devices learn to drop the note. */
@Entity('note_members')
@Index('IDX_note_members_user_change', ['userId', 'changeSeq'])
export class NoteMember {
  @PrimaryColumn({
    name: 'note_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_note_members',
  })
  noteId: string;

  @PrimaryColumn({
    name: 'user_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_note_members',
  })
  userId: string;

  @ManyToOne(() => Note, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'note_id',
    foreignKeyConstraintName: 'FK_note_members_note',
  })
  note: Note;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_note_members_user',
  })
  user: User;

  @Column({ type: 'varchar', length: 10 })
  role: Role;

  /** Where the note's last change falls among all changes this person sees. */
  @Column({
    name: 'change_seq',
    type: 'bigint',
    default: 0,
    transformer: bigintAsNumber,
  })
  changeSeq: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'left_at', type: 'timestamptz', nullable: true })
  leftAt: Date | null;

  /** When the owner last set this role by hand. Older links cannot undo it. */
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;
}
