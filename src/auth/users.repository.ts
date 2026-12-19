import { Injectable } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';
import type { users as UserRow } from '../generated/prisma/client';

/** What the rest of the app sees. Never the plaintext password — only the hash. */
export interface User {
  id: string;
  username: string;
  passwordHash: string;
  scopes: string[];
}

/**
 * The REPOSITORY pattern paying off: on Day 2 this was a `Map` filled in
 * onModuleInit; today it is Postgres via Prisma — and AuthService, the guard
 * and every test are unchanged, because they only ever saw these two methods.
 * (Seeding moved to `pnpm db:seed`; see src/db/seed.ts.)
 */
@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByUsername(username: string): Promise<User | undefined> {
    const row = await this.prisma.users.findUnique({ where: { username } });
    return row ? toUser(row) : undefined;
  }

  async findById(id: string): Promise<User | undefined> {
    const row = await this.prisma.users.findUnique({ where: { id } });
    return row ? toUser(row) : undefined;
  }
}

// DB columns are snake_case; our domain objects are camelCase. Map at the edge.
function toUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    scopes: row.scopes,
  };
}
