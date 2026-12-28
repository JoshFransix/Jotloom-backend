import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Note } from './note.entity';

/** One change to a note, in Yjs format. */
@Entity('note_updates')
export class NoteUpdate {
  @PrimaryColumn({
    name: 'note_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_note_updates',
  })
  noteId: string;

  @PrimaryColumn({
    type: 'integer',
    primaryKeyConstraintName: 'PK_note_updates',
  })
  version: number;

  @ManyToOne(() => Note, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'note_id',
    foreignKeyConstraintName: 'FK_note_updates_note',
  })
  note: Note;

  @Column('bytea')
  data: Buffer;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
