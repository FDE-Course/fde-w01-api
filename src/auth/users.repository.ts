import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import bcrypt from 'bcryptjs';

/** What we store per user. Never store plaintext passwords — only the hash. */
export interface User {
  id: string;
  username: string;
  passwordHash: string;
  scopes: string[];
}

// Seed data. Plaintext lives ONLY here, for the classroom; Day 3 moves users to Postgres.
const SEED_USERS = [
  { id: 'u_alice', username: 'alice', password: 'alice123', scopes: ['chat:read', 'chat:write'] },
  { id: 'u_viewer', username: 'viewer', password: 'viewer123', scopes: ['chat:read'] },
  {
    id: 'u_admin',
    username: 'admin',
    password: 'admin123',
    scopes: ['chat:read', 'chat:write', 'admin'],
  },
];

/**
 * In-memory user store — a "repository" hides HOW data is stored behind
 * simple methods, so swapping the Map for Postgres tomorrow changes one file.
 *
 * LIFECYCLE HOOK TEACHING MOMENT:
 * Constructors must be synchronous and cheap. Hashing passwords is async and
 * slow (bcrypt is deliberately slow!), so we do it in `onModuleInit()`, which
 * Nest awaits after DI wiring but BEFORE the app starts accepting requests.
 * Same place you'd open a DB connection or warm a cache.
 */
@Injectable()
export class UsersRepository implements OnModuleInit {
  private readonly logger = new Logger(UsersRepository.name);
  private readonly usersByName = new Map<string, User>();

  async onModuleInit(): Promise<void> {
    for (const seed of SEED_USERS) {
      // Cost factor 10 = 2^10 rounds. Async API runs on libuv's thread pool...
      // well, for bcryptjs (pure JS) it yields between rounds so the event loop
      // keeps breathing. See /pitfalls for what happens with the *Sync version.
      const passwordHash = await bcrypt.hash(seed.password, 10);
      this.usersByName.set(seed.username, {
        id: seed.id,
        username: seed.username,
        passwordHash,
        scopes: seed.scopes,
      });
    }
    this.logger.log(`Seeded ${this.usersByName.size} users`);
  }

  findByUsername(username: string): User | undefined {
    return this.usersByName.get(username);
  }

  findById(id: string): User | undefined {
    return [...this.usersByName.values()].find((u) => u.id === id);
  }
}
