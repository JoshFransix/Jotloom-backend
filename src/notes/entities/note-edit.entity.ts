import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Note } from './note.entity';

/** What was written to a note in one go. Its history is all of these in order. */
@Entity('note_edits')
export class NoteEdit {
  @PrimaryColumn({
    name: 'note_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_note_edits',
  })
  noteId: string;

  @PrimaryColumn({
    name: 'first_version',
    type: 'integer',
    primaryKeyConstraintName: 'PK_note_edits',
  })
  firstVersion: number;

  @Column({ name: 'last_version', type: 'integer' })
  lastVersion: number;

  @ManyToOne(() => Note, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'note_id',
    foreignKeyConstraintName: 'FK_note_edits_note',
  })
  note: Note;

  @Column({ name: 'author_ids', type: 'uuid', array: true })
  authorIds: string[];

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;

  @Column({ name: 'ended_at', type: 'timestamptz' })
  endedAt: Date;

  /** Whatever is written next goes into an edit of its own. */
  @Column({ name: 'is_closed', type: 'boolean', default: false })
  isClosed: boolean;

  /** All of its changes, as one Yjs update. */
  @Column('bytea')
  data: Buffer;
}
