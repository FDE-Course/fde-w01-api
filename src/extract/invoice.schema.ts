import { z } from 'zod';

/**
 * The TARGET of extraction. One Zod schema, three jobs (same idea as Day 2 DTOs):
 *  1. TypeScript type (`Invoice`)           — compile time
 *  2. JSON Schema for the LLM (`z.toJSONSchema`) — what we ASK for
 *  3. Runtime validation (`safeParse`)      — what we ACCEPT
 * `.describe()` texts end up in the JSON Schema: they are instructions to the model.
 */
export const Invoice = z.object({
  invoiceNumber: z.string(),
  vendorName: z.string(),
  invoiceDate: z.string().describe('ISO date YYYY-MM-DD'),
  currency: z.string().length(3).describe('ISO 4217, e.g. INR, USD'),
  lineItems: z
    .array(
      z.object({
        description: z.string(),
        quantity: z.number().positive(),
        unitPrice: z.number().nonnegative(),
      }),
    )
    .min(1),
  subtotal: z.number().nonnegative(),
  tax: z.number().nonnegative(),
  total: z.number().nonnegative(),
});
export type Invoice = z.infer<typeof Invoice>;

/** Zod 4 → JSON Schema. `$schema` is dropped: some providers reject unknown keywords. */
function toJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(Invoice) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export const INVOICE_SCHEMA = {
  name: 'invoice',
  description: 'Save the structured fields extracted from one invoice.',
  jsonSchema: toJsonSchema(),
};
