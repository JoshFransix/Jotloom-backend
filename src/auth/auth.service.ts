import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { SessionsService } from '../sessions/sessions.service';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { LoginDto, SignUpDto } from './dto/auth.dto';
import { GoogleProfile } from './google.service';

export interface AccessTokenPayload {
  sub: string;
}

const toProfile = ({ id, email, fullName, avatarUrl }: User) => ({
  id,
  email,
  full_name: fullName,
  avatar_url: avatarUrl,
});

@Injectable()
export class AuthService {
  // Checked when the email is unknown, so both answers take the same time.
  private readonly decoy = hash('decoy');

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly jwt: JwtService,
  ) {}

  async signUp({ email, password, full_name }: SignUpDto) {
    const user = await this.users.create({
      email,
      fullName: full_name,
      passwordHash: await hash(password),
    });
    if (!user) {
      throw new ConflictException('An account with this email already exists');
    }
    return this.signIn(user);
  }

  async login({ email, password }: LoginDto) {
    const user = await this.users.findForLogin(email);
    const isValid = await verify(
      user?.passwordHash ?? (await this.decoy),
      password,
    );
    if (!user?.passwordHash || !isValid) {
      throw new UnauthorizedException('Wrong email or password');
    }
    return this.signIn(user);
  }

  /**
   * Returns the session token. An email that already belongs to a password
   * account is refused: nobody has proved they own that address, so joining the
   * two could hand the account to whoever registered it first.
   */
  async loginWithGoogle({ id, email, name, picture }: GoogleProfile) {
    const user =
      (await this.users.findByGoogleId(id)) ??
      (await this.users.create(
        { email, fullName: name, avatarUrl: picture },
        id,
      ));
    if (!user) {
      throw new ConflictException('An account with this email already exists');
    }
    return this.sessions.start(user.id);
  }

  async refresh(current: string | undefined) {
    const { userId, token } = await this.sessions.rotate(current);
    return { token, body: await this.respond(await this.requireUser(userId)) };
  }

  logout(token: string | undefined) {
    return this.sessions.end(token);
  }

  async getProfile(userId: string) {
    return toProfile(await this.requireUser(userId));
  }

  private async requireUser(id: string) {
    const user = await this.users.findById(id);
    if (!user) throw new UnauthorizedException('Please log in again');
    return user;
  }

  private async signIn(user: User) {
    const token = await this.sessions.start(user.id);
    return { token, body: await this.respond(user) };
  }

  private async respond(user: User) {
    const payload: AccessTokenPayload = { sub: user.id };
    return {
      access_token: await this.jwt.signAsync(payload),
      user: toProfile(user),
    };
  }
}
