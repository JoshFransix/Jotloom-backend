import { Injectable, UnauthorizedException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { SignUpDto, LoginDto } from './dto/auth.dto';
import { AuthProvider } from '../users/entities/user.entity';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  async signUp(signUpDto: SignUpDto) {
    const { email, password, full_name } = signUpDto;

    // Check if user already exists
    const existingUser = await this.usersService.findByEmail(email);
    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Hash password
    const hashedPassword = await this.usersService.hashPassword(password);

    // Create user
    const user = await this.usersService.create({
      email,
      password: hashedPassword,
      fullName: full_name,
      provider: AuthProvider.LOCAL,
    });

    // Generate token
    const token = this.generateToken(user);

    return {
      access_token: token,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.fullName,
        avatar_url: user.avatarUrl,
      },
    };
  }

  async login(loginDto: LoginDto) {
    const { email, password } = loginDto;

    // Find user
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Check if user uses Google OAuth
    if (user.provider === AuthProvider.GOOGLE) {
      throw new UnauthorizedException(
        'This account uses Google sign-in. Please use Google to login.',
      );
    }

    // Verify password
    const isPasswordValid = await this.usersService.comparePassword(
      password,
      user.password,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Generate token
    const token = this.generateToken(user);

    return {
      access_token: token,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.fullName,
        avatar_url: user.avatarUrl,
      },
    };
  }

  async googleLogin(req: any) {
    if (!req.user) {
      throw new UnauthorizedException('No user from Google');
    }

    const { email, firstName, lastName, picture, googleId } = req.user;
    const fullName = `${firstName} ${lastName}`;

    // Check if user exists
    let user = await this.usersService.findByEmail(email);

    if (!user) {
      // Check by provider ID
      user = await this.usersService.findByProviderId(googleId, AuthProvider.GOOGLE);
    }

    if (!user) {
      // Create new user
      user = await this.usersService.create({
        email,
        fullName,
        provider: AuthProvider.GOOGLE,
        providerId: googleId,
        avatarUrl: picture,
      });
    } else if (user.provider === AuthProvider.LOCAL) {
      // Update existing local user to also support Google
      await this.usersService.update(user.id, {
        provider: AuthProvider.GOOGLE,
        providerId: googleId,
        avatarUrl: picture || user.avatarUrl,
      });
    }

    // Generate token
    const token = this.generateToken(user);

    return {
      access_token: token,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.fullName,
        avatar_url: user.avatarUrl,
      },
    };
  }

  private generateToken(user: any): string {
    const payload = {
      sub: user.id,
      email: user.email,
      full_name: user.fullName,
    };
    return this.jwtService.sign(payload);
  }

  async validateUser(userId: string) {
    return await this.usersService.findOne(userId);
  }
}
