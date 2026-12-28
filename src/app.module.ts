import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { ConversationsModule } from './conversations/conversations.module';
import { validateEnv } from './config/env.schema';
import { DbModule } from './db/db.module';
import { ExtractModule } from './extract/extract.module';
import { HealthController } from './health/health.controller';
import { LlmCallsModule } from './llm-calls/llm-calls.module';
import { LlmModule } from './llm/llm.module';
import { PitfallsController } from './pitfalls/pitfalls.controller';
import { PromptsModule } from './prompts/prompts.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { RedisModule } from './redis/redis.module';
import { TriageSamplesController } from './triage/triage-samples.controller';
import { TriageModule } from './triage/triage.module';

/**
 * The ROOT module — Nest builds the dependency graph starting here.
 *
 * A module groups related providers (services) and controllers, and declares
 * what it imports from / exports to other modules. Think of it as a
 * "wiring diagram", not as business logic.
 */
@Module({
  imports: [
    // Loads .env, runs our Zod validator, and makes ConfigService injectable
    // everywhere (isGlobal). Bad env => validateEnv() exits before anything starts.
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // Day 3 infrastructure. Both connect in onModuleInit, so a missing
    // Postgres/Redis stops the boot with a clear error.
    DbModule,
    RedisModule,
    LlmModule,
    LlmCallsModule,
    PromptsModule,
    RateLimitModule,
    AuthModule,
    ChatModule,
    ConversationsModule,
    ExtractModule,
    TriageModule,
    AdminModule,
  ],
  // The pitfalls demo endpoints burn CPU on purpose, and /dev/* serves dataset
  // samples — never expose them in production. (ConfigModule.forRoot above has already loaded .env into
  // process.env by the time this array is evaluated.)
  controllers: [
    HealthController,
    ...(process.env.NODE_ENV === 'production' ? [] : [PitfallsController, TriageSamplesController]),
  ],
})
export class AppModule {}
