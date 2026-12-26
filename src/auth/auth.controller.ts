import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { CookieOptions, Request, Response } from 'express';
import { Env } from '../config/env';
import { SESSION_LIFETIME } from '../sessions/sessions.service';
import { AuthGuard, UserId } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginDto, SignUpDto } from './dto/auth.dto';
import { GoogleFlow, GoogleService } from './google.service';

const SESSION_COOKIE = 'jotloom_session';
const GOOGLE_COOKIE = 'jotloom_google';
const MINUTE = 60 * 1000;
const FEW_TRIES = { default: { limit: 10, ttl: MINUTE } };

const readCookie = (req: Request, name: string) =>
  (req.cookies as Record<string, string | undefined>)[name];

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  private readonly frontendUrl: string;
  private readonly sessionCookie: CookieOptions;
  private readonly googleCookie: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleService,
    config: ConfigService<Env, true>,
  ) {
    const secure = config.get('NODE_ENV') === 'production';
    this.frontendUrl = config.get('FRONTEND_URL');
    this.sessionCookie = {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: '/auth',
    };
    // Google sends the person back from another site, which strict would drop.
    this.googleCookie = {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/auth/google',
    };
  }

  @Post('signup')
  @Throttle(FEW_TRIES)
  async signUp(
    @Body() dto: SignUpDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, body } = await this.auth.signUp(dto);
    this.setSession(res, token);
    return body;
  }

  @Post('login')
  @HttpCode(200)
  @Throttle(FEW_TRIES)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, body } = await this.auth.login(dto);
    this.setSession(res, token);
    return body;
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, body } = await this.auth.refresh(
      readCookie(req, SESSION_COOKIE),
    );
    this.setSession(res, token);
    return body;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(readCookie(req, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, this.sessionCookie);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@UserId() userId: string) {
    return this.auth.getProfile(userId);
  }

  @Get('providers')
  providers() {
    return { google: this.google.isEnabled };
  }

  @Get('google')
  startGoogle(@Res() res: Response) {
    if (!this.google.isEnabled) throw new NotFoundException();
    const { url, flow } = this.google.begin();
    res.cookie(GOOGLE_COOKIE, JSON.stringify(flow), {
      ...this.googleCookie,
      maxAge: 10 * MINUTE,
    });
    res.redirect(url);
  }

  @Get('google/callback')
  @Throttle(FEW_TRIES)
  async finishGoogle(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
  ) {
    if (!this.google.isEnabled) throw new NotFoundException();
    const flow = this.readFlow(req);
    res.clearCookie(GOOGLE_COOKIE, this.googleCookie);

    if (!code || !flow || flow.state !== state) {
      return this.backToLogin(res, 'google_failed');
    }
    try {
      const profile = await this.google.finish(code, flow.verifier);
      this.setSession(res, await this.auth.loginWithGoogle(profile));
      res.redirect(`${this.frontendUrl}/auth/callback`);
    } catch (error) {
      if (error instanceof ConflictException) {
        return this.backToLogin(res, 'email_taken');
      }
      this.logger.error(error);
      this.backToLogin(res, 'google_failed');
    }
  }

  private setSession(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, {
      ...this.sessionCookie,
      maxAge: SESSION_LIFETIME,
    });
  }

  private readFlow(req: Request): GoogleFlow | null {
    try {
      return JSON.parse(readCookie(req, GOOGLE_COOKIE) ?? '') as GoogleFlow;
    } catch {
      return null;
    }
  }

  private backToLogin(res: Response, error: string) {
    res.redirect(`${this.frontendUrl}/auth?login&error=${error}`);
  }
}
