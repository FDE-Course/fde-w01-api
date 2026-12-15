import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * ONE schema, three jobs:
 *  1. Runtime validation (the global ZodValidationPipe rejects bad bodies → 400).
 *  2. Static TypeScript type (z.infer) — no hand-written interface to drift.
 *  3. On Day 3, the same Zod style describes LLM *structured outputs*.
 *
 * Limits are not decoration: they cap cost and abuse (50 messages × 8000 chars
 * is the most text one request can push to a paid LLM).
 */
export const ChatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().min(1).max(8000),
});

export const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema).min(1).max(50),
  temperature: z.number().min(0).max(2).default(0.7), // default applied if omitted
  maxTokens: z.number().int().min(1).max(4096).default(512),
});

// createZodDto turns the schema into a CLASS. Nest needs a class (not a type)
// so the pipe can find the schema at runtime via `@Body() dto: ChatRequestDto`.
export class ChatRequestDto extends createZodDto(ChatRequestSchema) {}
