import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { SUPPORTED_GRANTS, TokenRequestSchema } from './dto/token-request.dto';
import { OAuthError } from './oauth-error';

/**
 * POST /auth/token — the OAuth2 token endpoint (RFC 6749 §3.2).
 *
 * Accepts BOTH `application/x-www-form-urlencoded` (the spec's format, what
 * OAuth libraries send) and JSON (handy for curl/Bruno). Both parsers fill
 * `req.body`, so the handler doesn't care which one was used.
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('token')
  @HttpCode(200) // Nest defaults POST to 201 Created; a token endpoint returns 200.
  @Header('Cache-Control', 'no-store') // RFC 6749: tokens must never be cached
  async token(@Body() body: unknown) {
    // We validate by hand here (instead of the global Zod pipe) because the
    // token endpoint must answer with OAuth2 error codes, not our generic
    // `validation_error` shape.
    const parsed = TokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      const grant = (body as { grant_type?: unknown } | undefined)?.grant_type;
      if (typeof grant === 'string' && !SUPPORTED_GRANTS.includes(grant as never)) {
        throw new OAuthError(
          400,
          'unsupported_grant_type',
          `grant_type "${grant}" is not supported`,
        );
      }
      throw new OAuthError(
        400,
        'invalid_request',
        parsed.error.issues[0]?.message ?? 'Invalid request',
      );
    }

    // `req` is narrowed by the discriminant: inside each case TypeScript knows
    // exactly which fields exist (username vs refresh_token).
    const req = parsed.data;
    const pair =
      req.grant_type === 'password'
        ? await this.auth.passwordGrant(req.username, req.password, req.scope)
        : await this.auth.refreshGrant(req.refresh_token);

    // Exact RFC 6749 §5.1 response shape (snake_case on purpose).
    return {
      access_token: pair.accessToken,
      token_type: 'Bearer',
      expires_in: pair.expiresIn,
      refresh_token: pair.refreshToken,
      scope: pair.scope,
    };
  }
}
