import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { Env } from '../config/env';

export interface GoogleProfile {
  id: string;
  email: string;
  name: string;
  picture: string | null;
}

/** Kept in a cookie while the person is away on Google's page. */
export interface GoogleFlow {
  state: string;
  verifier: string;
}

interface IdToken {
  aud: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

const TIMEOUT = 10_000;
const random = () => randomBytes(32).toString('base64url');

@Injectable()
export class GoogleService {
  private readonly logger = new Logger(GoogleService.name);
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private readonly callbackUrl?: string;

  constructor(config: ConfigService<Env, true>) {
    this.clientId = config.get('GOOGLE_CLIENT_ID');
    this.clientSecret = config.get('GOOGLE_CLIENT_SECRET');
    this.callbackUrl = config.get('GOOGLE_CALLBACK_URL');
  }

  get isEnabled() {
    return !!(this.clientId && this.clientSecret && this.callbackUrl);
  }

  begin(): { url: string; flow: GoogleFlow } {
    const flow = { state: random(), verifier: random() };
    const query = new URLSearchParams({
      client_id: this.clientId!,
      redirect_uri: this.callbackUrl!,
      response_type: 'code',
      scope: 'openid email profile',
      state: flow.state,
      code_challenge: createHash('sha256')
        .update(flow.verifier)
        .digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return {
      url: `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`,
      flow,
    };
  }

  async finish(code: string, verifier: string): Promise<GoogleProfile> {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT),
      body: new URLSearchParams({
        client_id: this.clientId!,
        client_secret: this.clientSecret!,
        redirect_uri: this.callbackUrl!,
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
      }),
    });
    if (!response.ok) {
      this.logger.warn(`Google refused the code with ${response.status}`);
      throw new UnauthorizedException('Google sign-in failed');
    }

    // Straight from Google over TLS, so the signature adds nothing here.
    const { id_token } = (await response.json()) as { id_token: string };
    const token = JSON.parse(
      Buffer.from(id_token.split('.')[1], 'base64url').toString(),
    ) as IdToken;
    if (token.aud !== this.clientId || !token.email || !token.email_verified) {
      throw new UnauthorizedException('Google sign-in failed');
    }
    return {
      id: token.sub,
      email: token.email.toLowerCase(),
      name: (token.name || token.email.split('@')[0]).slice(0, 100),
      picture: token.picture ?? null,
    };
  }
}
