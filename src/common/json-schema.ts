import { z } from 'zod';

/** Zod 4 → JSON Schema for the LLM. `$schema` is dropped: some providers reject unknown keywords. */
export function toJsonSchema(zodSchema: z.ZodType): Record<string, unknown> {
  const schema = z.toJSONSchema(zodSchema) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
