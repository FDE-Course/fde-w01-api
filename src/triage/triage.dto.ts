import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const TriageRequestSchema = z.object({
  email: z.string().trim().min(1).max(20_000), // same cap as /extract
});
export class TriageRequestDto extends createZodDto(TriageRequestSchema) {}
