import { Invoice } from './invoice.schema';

export type Validation = { ok: true; data: Invoice } | { ok: false; errors: string[] };

/**
 * Step 1: is it JSON at all?  Step 2: does it match the Zod schema?
 * Models in json_mode sometimes wrap JSON in ```json fences; stripping them
 * is a tolerated, documented leniency — anything else must be real JSON.
 */
export function parseInvoice(raw: string): Validation {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['output is not valid JSON'] };
  }
  const result = Invoice.safeParse(json);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}
