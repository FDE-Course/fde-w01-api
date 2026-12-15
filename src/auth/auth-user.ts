import type { Request } from 'express';

/** The identity JwtAuthGuard attaches to `req.user` after verifying a token. */
export interface AuthUser {
  id: string;
  username: string;
  scopes: string[];
}

export type AuthenticatedRequest = Request & { user?: AuthUser };
