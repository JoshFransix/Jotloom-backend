import { Injectable } from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';
import { Identity } from './entities/identity.entity';
import { User } from './entities/user.entity';

type NewUser = Pick<User, 'email' | 'fullName'> &
  Partial<Pick<User, 'passwordHash' | 'avatarUrl'>>;

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class UsersService {
  constructor(private readonly db: DataSource) {}

  /** Null when the email is taken. */
  async create(user: NewUser, googleId?: string): Promise<User | null> {
    try {
      return await this.db.transaction(async (tx) => {
        const created = await tx.save(User, user);
        if (googleId) {
          await tx.insert(Identity, {
            provider: 'google',
            subject: googleId,
            userId: created.id,
          });
        }
        return created;
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === UNIQUE_VIOLATION
      ) {
        return null;
      }
      throw error;
    }
  }

  findById(id: string): Promise<User | null> {
    return this.db.getRepository(User).findOneBy({ id });
  }

  findForLogin(email: string): Promise<User | null> {
    return this.db
      .getRepository(User)
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where({ email })
      .getOne();
  }

  async findByGoogleId(subject: string): Promise<User | null> {
    const identity = await this.db.getRepository(Identity).findOne({
      where: { provider: 'google', subject },
      relations: { user: true },
    });
    return identity?.user ?? null;
  }
}
