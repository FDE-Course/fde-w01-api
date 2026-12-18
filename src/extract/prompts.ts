import type { ChatMessage, ExtractMethod } from '../llm/llm-provider.interface';
import { INVOICE_SCHEMA } from './invoice.schema';

const SYSTEM = [
  'You extract structured data from invoices (emails, PDFs turned into text, OCR output).',
  'Use only information present in the text. Dates as YYYY-MM-DD. Currency as an ISO 4217 code.',
  'Numbers are plain JSON numbers: no currency symbols, no thousands separators.',
  'If the tax is not mentioned, use 0.',
].join(' ');

/**
 * json_mode only promises "some valid JSON", so the schema has to travel in
 * the PROMPT. The other two methods hand the schema to the API directly.
 */
export function extractionMessages(text: string, method: ExtractMethod): ChatMessage[] {
  const schemaHint =
    method === 'json_mode'
      ? `\nReply with ONE JSON object matching this JSON Schema:\n${JSON.stringify(INVOICE_SCHEMA.jsonSchema)}`
      : '';
  return [
    { role: 'system', content: SYSTEM + schemaHint },
    { role: 'user', content: `Invoice text:\n"""\n${text}\n"""` },
  ];
}

/**
 * THE REPAIR PROMPT: show the model its own output and the validator's
 * complaints, and ask for a corrected version. Cheap, and it fixes most
 * near-misses (a missing field, a string where a number belongs).
 */
export function repairMessages(
  original: ChatMessage[],
  previousOutput: string,
  errors: string[],
): ChatMessage[] {
  return [
    ...original,
    { role: 'assistant', content: previousOutput || '(empty output)' },
    {
      role: 'user',
      content:
        `That output failed validation:\n- ${errors.join('\n- ')}\n` +
        'Return the corrected JSON object only, with every required field.',
    },
  ];
}
