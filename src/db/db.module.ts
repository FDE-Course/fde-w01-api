import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { MigrationsRunner } from './migrations.runner';
import { PgPool } from './pg-pool';
import { PrismaService } from './prisma.service';

type Config = ConfigService<Env, true>;

/**
 * Database wiring. Two clients, two jobs:
 *   PgPool        — raw SQL: the migration runner (advisory lock, transactions).
 *   PrismaService — typed queries everywhere else.
 * @Global so feature modules can inject them without importing DbModule.
 */
@Global()
@Module({
  providers: [
    {
      provide: PgPool,
      useFactory: (config: Config) => new PgPool(config.get('DATABASE_URL', { infer: true })),
      inject: [ConfigService],
    },
    {
      provide: PrismaService,
      useFactory: (config: Config) =>
        new PrismaService(config.get('DATABASE_URL', { infer: true })),
      inject: [ConfigService],
    },
    MigrationsRunner, // its onModuleInit migrates before the app starts listening
  ],
  exports: [PgPool, PrismaService],
})
export class DbModule {}
