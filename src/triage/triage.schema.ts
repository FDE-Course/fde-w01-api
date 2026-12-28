import { z } from 'zod';
import { toJsonSchema } from '../common/json-schema';
import type { StructuredTarget } from '../extract/structured.types';

// What each value MEANS is written down in definitions.md.
export const Category = z.enum([
  'order_status',
  'refund',
  'damaged_item',
  'payment',
  'account',
  'other',
]);
export const Priority = z.enum(['low', 'normal', 'urgent']);

/**
 * Enums, not free strings: an email that talks the model into answering
 * "refund_approved" fails validation, because that category does not exist.
 */
export const TriageResult = z.object({
  category: Category,
  priority: Priority,
  orderId: z
    .string()
    .regex(/^KK-\d{5}$/)
    .nullable(), // null when the email has none
  language: z.enum(['en', 'mixed', 'other']), // mixed = English with Malayalam/Hindi etc.
  summary: z.string().min(1).max(160), // one sentence, at most ~20 words
});
export type TriageResult = z.infer<typeof TriageResult>;

export const TRIAGE_TARGET: StructuredTarget<TriageResult> = {
  kind: 'triage',
  schema: {
    name: 'triage',
    description: 'Save the triage result for one customer support email.',
    jsonSchema: toJsonSchema(TriageResult),
  },
  zod: TriageResult,
};
