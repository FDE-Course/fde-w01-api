import bcrypt from 'bcryptjs';
import { ulid } from 'ulid';
import type { PrismaClient } from '../generated/prisma/client';

// Seed data — the same three users as Day 2. Plaintext lives ONLY here, for the classroom.
export const SEED_USERS = [
  { username: 'alice', password: 'alice123', scopes: ['chat:read', 'chat:write'] },
  { username: 'viewer', password: 'viewer123', scopes: ['chat:read'] },
  { username: 'admin', password: 'admin123', scopes: ['chat:read', 'chat:write', 'admin'] },
];

/**
 * Idempotent seed: `upsert` = insert if missing, update if present. Running
 * `pnpm db:seed` twice leaves exactly three users (and keeps their ids, so
 * existing conversations still point at them).
 */
export async function seedUsers(prisma: PrismaClient): Promise<void> {
  for (const seed of SEED_USERS) {
    const passwordHash = await bcrypt.hash(seed.password, 10);
    await prisma.users.upsert({
      where: { username: seed.username },
      create: {
        id: ulid(),
        username: seed.username,
        password_hash: passwordHash,
        scopes: seed.scopes,
      },
      update: { password_hash: passwordHash, scopes: seed.scopes },
    });
  }
}
