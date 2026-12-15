import { HttpException } from '@nestjs/common';

/**
 * OAuth2 (RFC 6749 §5.2) defines a standard error body for the token endpoint:
 *   { "error": "invalid_grant", "error_description": "..." }
 * Clients (and libraries) switch on the `error` code, so we must use the
 * exact registered values instead of inventing our own.
 */
export type OAuthErrorCode =
  | 'invalid_request' // malformed body / missing field
  | 'invalid_grant' // bad credentials, or bad/expired/reused refresh token
  | 'invalid_scope' // asked for a scope you are not allowed to have
  | 'unsupported_grant_type'; // grant_type we don't implement

export class OAuthError extends HttpException {
  constructor(status: 400 | 401, error: OAuthErrorCode, description: string) {
    // HttpException(body, status): Nest serialises `body` as the JSON response.
    super({ error, error_description: description }, status);
  }
}
