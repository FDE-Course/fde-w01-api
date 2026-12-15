import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { AuthenticatedRequest } from './auth-user';
import { SCOPES_KEY } from './scopes.decorator';

/**
 * AUTHORIZATION: "you are authenticated, but are you ALLOWED to do this?"
 * Must run AFTER JwtAuthGuard (it needs req.user).
 *
 * 401 vs 403 — a classic interview question:
 *   401 Unauthorized = we don't know who you are (missing/bad/expired token).
 *   403 Forbidden    = we know who you are, and the answer is no.
 */
@Injectable()
export class ScopesGuard implements CanActivate {
  // Reflector is Nest's helper to read metadata set by decorators.
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // Look on the handler first, then the controller class; handler wins.
    const required = this.reflector.getAllAndOverride<string[] | undefined>(SCOPES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true; // no @RequireScopes => open

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const granted = req.user?.scopes ?? [];
    const missing = required.filter((s) => !granted.includes(s));
    if (missing.length === 0) return true;

    // RFC 6750 §3.1: tell the client which scope it would need.
    const res = context.switchToHttp().getResponse<Response>();
    res.setHeader(
      'WWW-Authenticate',
      `Bearer error="insufficient_scope", scope="${required.join(' ')}"`,
    );
    throw new ForbiddenException({
      error: 'insufficient_scope',
      error_description: `Requires scope: ${required.join(' ')}`,
    });
  }
}
