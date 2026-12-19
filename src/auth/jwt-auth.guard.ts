import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from './auth-user';
import { TokenService } from './token.service';
import { UsersRepository } from './users.repository';

/**
 * A GUARD runs before the route handler and answers one question:
 * "may this request proceed?" (return true) — or throws to reject it.
 *
 * This one implements Bearer-token AUTHENTICATION (who are you?).
 * ScopesGuard handles AUTHORIZATION (what are you allowed to do?).
 * Order matters: @UseGuards(JwtAuthGuard, ScopesGuard).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UsersRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // ExecutionContext is transport-agnostic (HTTP, WebSocket, RPC...);
    // switchToHttp() gives us the Express req/res.
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();

    // Header format: "Authorization: Bearer <jwt>"
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      return this.reject(res, 'Missing bearer token');
    }

    try {
      const { sub, scope } = await this.tokens.verifyAccessToken(token);
      const user = await this.users.findById(sub);
      if (!user) return this.reject(res, 'Unknown user');
      // Scopes come from the TOKEN (what was granted), not from the user record.
      req.user = { id: user.id, username: user.username, scopes: scope.split(' ').filter(Boolean) };
      return true;
    } catch (err) {
      // jose throws JWTExpired, JWSSignatureVerificationFailed, JWTClaimValidationFailed...
      const expired = (err as { code?: string }).code === 'ERR_JWT_EXPIRED';
      return this.reject(res, expired ? 'Token expired' : 'Invalid token');
    }
  }

  /**
   * RFC 6750 §3: a 401 for a bearer-protected resource MUST include a
   * WWW-Authenticate header. Clients read `error="invalid_token"` to know
   * they should try their refresh token.
   */
  private reject(res: Response, description: string): never {
    res.setHeader(
      'WWW-Authenticate',
      `Bearer error="invalid_token", error_description="${description}"`,
    );
    throw new UnauthorizedException({ error: 'invalid_token', error_description: description });
  }
}
