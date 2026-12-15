import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { jwtVerify, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import type { Env } from '../config/env.schema';

/** The claims we put inside our JWTs (beyond the registered iss/aud/exp/...). */
interface OurClaims {
  typ: 'access' | 'refresh'; // stops a refresh token being used as an access token
  scope: string; // space-separated, OAuth2 style: "chat:read chat:write"
  family?: string; // refresh tokens only — see rotation below
}

/** Server-side record of every refresh token we've issued (by its jti). */
interface RefreshRecord {
  userId: string;
  family: string;
  used: boolean;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds until the ACCESS token expires
  scope: string;
}

/**
 * Signs and verifies JWTs using `jose` (instead of passport-jwt) so you can SEE
 * every step: which algorithm, which claims, which checks.
 *
 * Access token  = short-lived (15 min), sent on every request, stateless check.
 * Refresh token = long-lived (7 days), only sent to /auth/token, tracked server-side.
 */
@Injectable()
export class TokenService {
  // HS256 = HMAC-SHA256 with one shared secret (sign + verify with the same key).
  private readonly secret: Uint8Array;

  // In-memory refresh-token store. Production: Redis/Postgres with a TTL so it
  // doesn't grow forever (Day 3). Access tokens are NOT stored — they're stateless.
  private readonly refreshTokens = new Map<string, RefreshRecord>();
  private readonly revokedFamilies = new Set<string>();

  constructor(private readonly config: ConfigService<Env, true>) {
    this.secret = new TextEncoder().encode(this.config.get('JWT_SECRET', { infer: true }));
  }

  /** Issue a fresh access + refresh pair. `family` groups a chain of refreshes. */
  async issueTokenPair(
    userId: string,
    scope: string,
    family: string = randomUUID(),
  ): Promise<TokenPair> {
    const accessTtl = this.config.get('ACCESS_TOKEN_TTL_SEC', { infer: true });
    const refreshTtl = this.config.get('REFRESH_TOKEN_TTL_SEC', { infer: true });

    const accessToken = await this.sign({ typ: 'access', scope }, userId, accessTtl, randomUUID());

    // Remember the refresh token's jti so we can detect when it's used twice.
    const refreshJti = randomUUID();
    this.refreshTokens.set(refreshJti, { userId, family, used: false });
    const refreshToken = await this.sign(
      { typ: 'refresh', scope, family },
      userId,
      refreshTtl,
      refreshJti,
    );
    return { accessToken, refreshToken, expiresIn: accessTtl, scope };
  }

  /** Verify an access token; throws if invalid, expired, or the wrong type. */
  async verifyAccessToken(token: string): Promise<{ sub: string; scope: string }> {
    const claims = await this.verify(token);
    if (claims.typ !== 'access') throw new Error('not an access token');
    return { sub: claims.sub, scope: claims.scope };
  }

  /**
   * REFRESH TOKEN ROTATION + REUSE DETECTION (OAuth 2.0 Security BCP §4.14).
   *
   * Rotation: every refresh returns a NEW refresh token and marks the old one
   * used. A refresh token is therefore single-use.
   *
   * Reuse detection — the stolen-token defence: suppose an attacker steals
   * Alice's refresh token. Now two parties hold it. Whoever uses it SECOND
   * presents a token already marked `used`. We can't tell which one is the
   * attacker, so we revoke the whole FAMILY (every token descended from the
   * same login). Both get logged out; Alice simply logs in again, while the
   * attacker's stolen chain is dead.
   */
  async rotateRefreshToken(token: string): Promise<TokenPair> {
    const claims = await this.verify(token); // signature, exp, iss, aud
    if (claims.typ !== 'refresh' || !claims.family) throw new Error('not a refresh token');

    const record = this.refreshTokens.get(claims.jti);
    if (!record || this.revokedFamilies.has(record.family)) {
      throw new Error('refresh token revoked or unknown');
    }
    if (record.used) {
      this.revokedFamilies.add(record.family); // 🚨 reuse => kill the whole family
      throw new Error('refresh token reuse detected — family revoked');
    }

    record.used = true;
    // Same family, same scopes as the original grant.
    return this.issueTokenPair(record.userId, claims.scope, record.family);
  }

  private async sign(
    claims: OurClaims,
    subject: string,
    ttlSec: number,
    jti: string,
  ): Promise<string> {
    return new SignJWT({ ...claims })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(subject) // sub: WHO the token is about
      .setIssuer(this.config.get('JWT_ISSUER', { infer: true })) // iss: WHO minted it
      .setAudience(this.config.get('JWT_AUDIENCE', { infer: true })) // aud: WHO may accept it
      .setIssuedAt() // iat
      .setExpirationTime(`${ttlSec}s`) // exp
      .setJti(jti) // jti: unique id — lets us track/revoke one token
      .sign(this.secret);
  }

  /**
   * jwtVerify checks: signature, `exp` (not expired), `iss` and `aud` match,
   * and that the algorithm is one we allow. Pinning `algorithms` prevents
   * "alg confusion" attacks (e.g. a forged token claiming alg "none").
   */
  protected async verify(token: string) {
    const { payload } = await jwtVerify<OurClaims>(token, this.secret, {
      issuer: this.config.get('JWT_ISSUER', { infer: true }),
      audience: this.config.get('JWT_AUDIENCE', { infer: true }),
      algorithms: ['HS256'],
    });
    if (!payload.sub || !payload.jti) throw new Error('token missing sub/jti');
    return payload as OurClaims & { sub: string; jti: string; exp: number };
  }
}
