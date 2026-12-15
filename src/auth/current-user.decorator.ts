import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest, AuthUser } from './auth-user';

/**
 * Custom PARAMETER decorator: `handler(@CurrentUser() user: AuthUser)`.
 * Cleaner than reaching into `@Req() req` and reading `req.user` everywhere,
 * and it keeps handlers free of Express types.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    // Only valid on routes protected by JwtAuthGuard, which sets req.user.
    return req.user as AuthUser;
  },
);
