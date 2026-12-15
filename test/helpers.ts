import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

/**
 * Boots the REAL AppModule (same pipes/parsers as main.ts) on an in-memory
 * HTTP server. `init()` runs lifecycle hooks, so users get seeded.
 * Pass `override` to swap a provider — e.g. a spy-able LLM provider.
 */
export async function createTestApp(override?: { token: unknown; value: unknown }) {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (override) builder = builder.overrideProvider(override.token).useValue(override.value);
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

/** Password grant, form-encoded — exactly like a real OAuth2 client. */
export async function login(app: INestApplication, username: string, password: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/token')
    .type('form')
    .send({ grant_type: 'password', username, password });
  return res.body as { access_token: string; refresh_token: string; scope: string };
}
