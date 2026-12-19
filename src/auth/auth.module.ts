import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RefreshTokenStore } from './refresh-token.store';
import { ScopesGuard } from './scopes.guard';
import { TokenService } from './token.service';
import { UsersRepository } from './users.repository';

/**
 * Auth feature module.
 * `providers` = classes Nest instantiates and injects (singletons by default).
 * `exports`   = the subset other modules may inject (ChatModule needs the guard
 *               and what the guard depends on).
 */
@Module({
  controllers: [AuthController],
  providers: [
    UsersRepository,
    RefreshTokenStore,
    TokenService,
    AuthService,
    JwtAuthGuard,
    ScopesGuard,
  ],
  exports: [UsersRepository, TokenService, JwtAuthGuard, ScopesGuard],
})
export class AuthModule {}
