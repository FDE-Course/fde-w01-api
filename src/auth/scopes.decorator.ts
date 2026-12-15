import { SetMetadata } from '@nestjs/common';

export const SCOPES_KEY = 'required_scopes';

/**
 * `@RequireScopes('chat:write')` on a handler or controller.
 *
 * A decorator like this does NOTHING by itself — it only attaches metadata
 * (key → value) to the method. ScopesGuard later READS that metadata with the
 * Reflector and enforces it. "Declare intent here, enforce it there."
 */
export const RequireScopes = (...scopes: string[]) => SetMetadata(SCOPES_KEY, scopes);
