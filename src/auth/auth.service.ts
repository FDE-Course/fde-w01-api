import { Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { DependencyUnavailableException } from '../common/dependency-unavailable';
import { OAuthError } from './oauth-error';
import { TokenService, type TokenPair } from './token.service';
import { UsersRepository } from './users.repository';

// A real bcrypt hash of a random string. Used when the username does not exist
// so the response takes the same time either way (see comment below).
const DUMMY_HASH = '$2b$10$XVZkxo0HVdQ.23zXlLcED.XxiH0F5Z/395oSjIOQNNgjvuPfVNE4W';

/** Business logic for the OAuth2 grants. The controller just maps HTTP <-> this. */
@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
  ) {}

  /** grant_type=password: trade username + password for a token pair. */
  async passwordGrant(username: string, password: string, scope?: string): Promise<TokenPair> {
    const user = await this.users.findByUsername(username);

    // Always run bcrypt, even for unknown users. Otherwise "user not found"
    // answers in 1 ms and "wrong password" in 80 ms — a timing side-channel
    // that lets attackers enumerate valid usernames.
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      // Same message for both cases, for the same reason.
      throw new OAuthError(401, 'invalid_grant', 'Invalid username or password');
    }

    // Scope DOWN-scoping: a client may ask for fewer scopes than the user has
    // (principle of least privilege), never more. No `scope` => all of them.
    const requested = scope ? scope.split(' ').filter(Boolean) : user.scopes;
    const notAllowed = requested.filter((s) => !user.scopes.includes(s));
    if (notAllowed.length > 0) {
      throw new OAuthError(400, 'invalid_scope', `Scope not allowed: ${notAllowed.join(' ')}`);
    }

    return this.tokens.issueTokenPair(user.id, requested.join(' '));
  }

  /** grant_type=refresh_token: trade a refresh token for a NEW pair (rotation). */
  async refreshGrant(refreshToken: string): Promise<TokenPair> {
    try {
      return await this.tokens.rotateRefreshToken(refreshToken);
    } catch (err) {
      // Redis down is OUR problem, not a bad token: surface it as 503.
      if (err instanceof DependencyUnavailableException) throw err;
      // Expired, forged, reused, revoked... all map to the same OAuth2 error.
      // Don't tell the caller WHICH check failed — that helps attackers.
      throw new OAuthError(401, 'invalid_grant', 'Invalid or expired refresh token');
    }
  }
}
