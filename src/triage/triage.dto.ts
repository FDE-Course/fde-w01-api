import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const TriageRequestSchema = z.object({
  email: z.string().trim().min(1).max(20_000), // same cap as /extract
  promptVersion: z.string().min(1).max(20).optional(), // default: TRIAGE_PROMPT_VERSION
});
export class TriageRequestDto extends createZodDto(TriageRequestSchema) {}
