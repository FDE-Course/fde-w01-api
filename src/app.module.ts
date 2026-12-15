import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { validateEnv } from './config/env.schema';
import { HealthController } from './health/health.controller';
import { LlmModule } from './llm/llm.module';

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
    LlmModule,
    AuthModule,
    ChatModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
