import 'reflect-metadata'; // polyfill used by decorators + DI metadata
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { Env } from './config/env.schema';
import { LLM_PROVIDER, type LlmProvider } from './llm/llm-provider.interface';

/**
 * Entry point. Kept tiny: create the app, apply shared setup, listen.
 * Everything reusable lives in app.setup.ts so tests boot the app identically.
 */
async function bootstrap() {
  // <NestExpressApplication> unlocks Express-specific APIs like useStaticAssets.
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);

  // Serve ./public (the SSE demo page) at http://localhost:3000/stream.html
  app.useStaticAssets(join(__dirname, '..', 'public'));

  // LIFECYCLE: listen for SIGTERM/SIGINT and run onModuleDestroy /
  // beforeApplicationShutdown hooks before exiting. Today nothing needs it;
  // on Day 3 this is how we close Postgres / Redis pools cleanly.
  app.enableShutdownHooks();

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });
  await app.listen(port);

  const llm = app.get<LlmProvider>(LLM_PROVIDER);
  new Logger('Bootstrap').log(
    `API on http://localhost:${port} — LLM provider: ${llm.name} (${llm.model})`,
  );
}

void bootstrap();
