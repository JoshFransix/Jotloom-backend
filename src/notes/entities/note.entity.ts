import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintAsNumber } from '../../database/transformers';
import { User } from '../../users/entities/user.entity';

/** What the server knows about a note. The text is in its updates. */
@Entity('notes')
@Index('IDX_notes_owner_change', ['ownerId', 'changeSeq'])
export class Note {
  /** Chosen by the device that made the note, which may be offline. */
  @PrimaryColumn('uuid')
  id: string;

  @Column({ name: 'owner_id', type: 'uuid' })
  ownerId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id', foreignKeyConstraintName: 'FK_notes_owner' })
  owner: User;

  /** The number of the last update. */
  @Column({ type: 'integer', default: 0 })
  version: number;

  /** Where the last change falls among all changes of the owner. */
  @Column({
    name: 'change_seq',
    type: 'bigint',
    default: 0,
    transformer: bigintAsNumber,
  })
  changeSeq: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}
