import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { isUUID } from 'class-validator';
import { DataSource, LessThan } from 'typeorm';
import { Session } from './entities/session.entity';

const DAY = 24 * 60 * 60 * 1000;
export const SESSION_LIFETIME = 30 * DAY;

/**
 * How long the previous token still works after a new one is issued. A phone
 * that loses its connection halfway through a refresh retries with the old one.
 */
export const RETRY_WINDOW = 60 * 1000;

const hash = (secret: string) =>
  createHash('sha256').update(secret).digest('hex');

const matches = (secret: string, stored: string | null) =>
  stored !== null &&
  timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(stored));

const newSecret = () => randomBytes(32).toString('base64url');

function parse(token: string | undefined) {
  const [id, secret] = (token ?? '').split('.');
  return isUUID(id) && secret ? { id, secret } : null;
}

@Injectable()
export class SessionsService {
  constructor(private readonly db: DataSource) {}

  async start(userId: string): Promise<string> {
    const sessions = this.db.getRepository(Session);
    await sessions.delete({ userId, expiresAt: LessThan(new Date()) });

    const secret = newSecret();
    const { id } = await sessions.save({
      userId,
      secretHash: hash(secret),
      expiresAt: new Date(Date.now() + SESSION_LIFETIME),
    });
    return `${id}.${secret}`;
  }

  /**
   * Swaps the token for a new one. An old token coming back means somebody
   * copied it, so the whole session ends.
   */
  async rotate(
    token: string | undefined,
  ): Promise<{ userId: string; token: string }> {
    const parsed = parse(token);
    if (!parsed) throw new UnauthorizedException('Please log in again');

    const rotated = await this.db.transaction(async (tx) => {
      const sessions = tx.getRepository(Session);
      const session = await sessions.findOne({
        where: { id: parsed.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!session) return null;

      const now = new Date();
      const isCurrent = matches(parsed.secret, session.secretHash);
      const isRetry =
        matches(parsed.secret, session.previousHash) &&
        now.getTime() - session.rotatedAt.getTime() < RETRY_WINDOW;

      if (session.expiresAt < now || (!isCurrent && !isRetry)) {
        await sessions.delete(session.id);
        return null;
      }

      const secret = newSecret();
      await sessions.update(session.id, {
        secretHash: hash(secret),
        previousHash: hash(parsed.secret),
        // A retry keeps the first time, so it cannot extend its own window.
        rotatedAt: isCurrent ? now : session.rotatedAt,
        expiresAt: new Date(now.getTime() + SESSION_LIFETIME),
      });
      return { userId: session.userId, token: `${session.id}.${secret}` };
    });

    if (!rotated) throw new UnauthorizedException('Please log in again');
    return rotated;
  }

  async end(token: string | undefined): Promise<void> {
    const parsed = parse(token);
    if (!parsed) return;
    const sessions = this.db.getRepository(Session);
    const session = await sessions.findOneBy({ id: parsed.id });
    const isTheirs =
      session &&
      (matches(parsed.secret, session.secretHash) ||
        matches(parsed.secret, session.previousHash));
    if (isTheirs) await sessions.delete(session.id);
  }
}
