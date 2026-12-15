import { BadRequestException, type INestApplication } from '@nestjs/common';
import express from 'express';
import { createZodValidationPipe } from 'nestjs-zod';
import type { ZodError } from 'zod';

/**
 * Global middleware/pipes shared by main.ts AND the e2e tests, so the app under
 * test is configured exactly like the real one.
 */
export function configureApp(app: INestApplication): void {
  // OAuth2 token requests are traditionally `application/x-www-form-urlencoded`.
  // Nest enables the JSON body parser by default; this adds the form parser.
  app.use(express.urlencoded({ extended: false }));

  // A PIPE transforms/validates input before it reaches the handler.
  // Registering it globally means every `@Body() dto: SomeZodDto` is validated
  // against its Zod schema automatically. We customise the error body shape.
  const ValidationPipe = createZodValidationPipe({
    createValidationException: (error: unknown) =>
      new BadRequestException({ error: 'validation_error', issues: (error as ZodError).issues }),
  });
  app.useGlobalPipes(new ValidationPipe());

  // CORS: allow browser pages served from any localhost port to call us.
  app.enableCors({ origin: /^http:\/\/localhost(:\d+)?$/ });
}
