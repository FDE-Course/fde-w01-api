import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { EXTRACT_METHODS } from '../llm/llm-provider.interface';

export const ExtractRequestSchema = z.object({
  text: z.string().min(1).max(20_000), // invoice email or OCR text
  method: z.enum(EXTRACT_METHODS),
});
export class ExtractRequestDto extends createZodDto(ExtractRequestSchema) {}
