import type { Invoice } from './invoice.schema';

const TOLERANCE = 0.01; // floating point + rounding on the original invoice

/**
 * SCHEMA-VALID IS NOT THE SAME AS CORRECT.
 * Zod checked the SHAPE (types, required fields). It cannot know that the
 * numbers must add up. A model can return perfectly typed nonsense — e.g.
 * read the total from the wrong line. These rules catch some of that.
 *
 * We REPORT failures instead of asking for a repair: the model may well be
 * right and the invoice itself wrong — a human should look.
 */
export function checkInvoiceRules(inv: Invoice): string[] {
  const errors: string[] = [];
  const lines = inv.lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0);

  if (Math.abs(inv.subtotal + inv.tax - inv.total) >= TOLERANCE) {
    errors.push(`subtotal + tax (${round(inv.subtotal + inv.tax)}) != total (${inv.total})`);
  }
  if (Math.abs(lines - inv.subtotal) >= TOLERANCE) {
    errors.push(`sum of quantity × unitPrice (${round(lines)}) != subtotal (${inv.subtotal})`);
  }
  return errors;
}

const round = (n: number) => Math.round(n * 100) / 100;
