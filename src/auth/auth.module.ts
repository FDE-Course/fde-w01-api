import { Module } from '@nestjs/common';

/**
 * Auth feature module — empty at the start of class.
 * We will add: UsersRepository (in-memory users), TokenService (JWT via jose),
 * AuthService, AuthController (POST /auth/token) and the guards.
 */
@Module({})
export class AuthModule {}
