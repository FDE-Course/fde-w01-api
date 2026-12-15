import { z } from 'zod';

/**
 * Body of POST /auth/token. A DISCRIMINATED UNION on `grant_type`:
 * Zod looks at that one field first and then validates against the matching
 * branch — and TypeScript narrows the type the same way in our `switch`.
 *
 * Field names are snake_case because that is what the OAuth2 spec mandates.
 */
export const PasswordGrantSchema = z.object({
  grant_type: z.literal('password'),
  username: z.string().min(1),
  password: z.string().min(1),
  scope: z.string().optional(), // e.g. "chat:read chat:write" (space-separated)
});

export const RefreshGrantSchema = z.object({
  grant_type: z.literal('refresh_token'),
  refresh_token: z.string().min(1),
});

export const TokenRequestSchema = z.discriminatedUnion('grant_type', [
  PasswordGrantSchema,
  RefreshGrantSchema,
]);

export type TokenRequest = z.infer<typeof TokenRequestSchema>;

// The grant types we implement — anything else is `unsupported_grant_type`.
export const SUPPORTED_GRANTS = TokenRequestSchema.options.map((o) => o.shape.grant_type.value);
