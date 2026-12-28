import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { InvitedRole } from './note-member.entity';
import { Note } from './note.entity';

/** Lets anyone who is logged in join a note. */
@Entity('note_links')
@Unique('UQ_note_links_token', ['token'])
export class NoteLink {
  @PrimaryColumn({
    name: 'note_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_note_links',
  })
  noteId: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 10,
    primaryKeyConstraintName: 'PK_note_links',
  })
  role: InvitedRole;

  @ManyToOne(() => Note, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'note_id',
    foreignKeyConstraintName: 'FK_note_links_note',
  })
  note: Note;

  /** Readable, so the owner can copy the link again. */
  @Column({ type: 'varchar', length: 32 })
  token: string;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
