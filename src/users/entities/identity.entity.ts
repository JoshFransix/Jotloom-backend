import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from './user.entity';

/** A way to sign in through another provider. */
@Entity('identities')
export class Identity {
  @PrimaryColumn({
    type: 'varchar',
    length: 20,
    primaryKeyConstraintName: 'PK_identities',
  })
  provider: 'google';

  /** The provider's own id for the person, which never changes. */
  @PrimaryColumn({
    type: 'varchar',
    primaryKeyConstraintName: 'PK_identities',
  })
  subject: string;

  @Index('IDX_identities_user')
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_identities_user',
  })
  user: User;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
