import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequireScopes } from '../auth/scopes.decorator';
import { ScopesGuard } from '../auth/scopes.guard';
import { UsageRepository } from './usage.repository';

const WINDOW_HOURS = 24;

/** Admin-only reporting. The `admin` scope is only granted to the admin user. */
@Controller('admin')
@UseGuards(JwtAuthGuard, ScopesGuard)
export class AdminController {
  constructor(private readonly usage: UsageRepository) {}

  /** GET /admin/usage — last 24 h: calls, tokens, cost, p50/p95 latency per user and per model. */
  @Get('usage')
  @RequireScopes('admin')
  async usageReport() {
    const [byUser, byModel] = await Promise.all([
      this.usage.byUser(WINDOW_HOURS),
      this.usage.byModel(WINDOW_HOURS),
    ]);
    return { windowHours: WINDOW_HOURS, byUser, byModel };
  }
}
