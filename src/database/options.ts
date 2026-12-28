import { join } from 'path';
import { DataSourceOptions } from 'typeorm';
import { Env } from '../config/env';
import { NoteEdit } from '../notes/entities/note-edit.entity';
import { NoteLink } from '../notes/entities/note-link.entity';
import { NoteMember } from '../notes/entities/note-member.entity';
import { NoteUpdate } from '../notes/entities/note-update.entity';
import { Note } from '../notes/entities/note.entity';
import { Session } from '../sessions/entities/session.entity';
import { Identity } from '../users/entities/identity.entity';
import { User } from '../users/entities/user.entity';

type DatabaseEnv = Pick<
  Env,
  | 'DATABASE_HOST'
  | 'DATABASE_PORT'
  | 'DATABASE_USER'
  | 'DATABASE_PASSWORD'
  | 'DATABASE_NAME'
>;

export const databaseOptions = (env: DatabaseEnv): DataSourceOptions => ({
  type: 'postgres',
  host: env.DATABASE_HOST,
  port: env.DATABASE_PORT,
  username: env.DATABASE_USER,
  password: env.DATABASE_PASSWORD,
  database: env.DATABASE_NAME,
  entities: [
    User,
    Identity,
    Session,
    Note,
    NoteUpdate,
    NoteMember,
    NoteLink,
    NoteEdit,
  ],
  migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
});
