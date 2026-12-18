import { Injectable } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';

export interface UsageRow {
  key: string; // username or model
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
}

/**
 * Reporting queries are where an ORM's query builder runs out of road —
 * percentiles need plain SQL. Prisma's `$queryRaw` tagged template still
 * sends PARAMETERS (no string concatenation → no SQL injection).
 *
 * percentile_cont(0.95): "95% of calls were faster than this". Averages hide
 * the slow tail; p95 is what your unhappiest users feel.
 */
@Injectable()
export class UsageRepository {
  constructor(private readonly prisma: PrismaService) {}

  byUser(sinceHours: number): Promise<UsageRow[]> {
    return this.prisma.$queryRaw<UsageRow[]>`
      select coalesce(u.username, '(none)')                        as "key",
             count(*)::int                                          as "calls",
             coalesce(sum(c.input_tokens), 0)::int                  as "inputTokens",
             coalesce(sum(c.output_tokens), 0)::int                 as "outputTokens",
             coalesce(sum(c.cost_usd), 0)::float8                   as "costUsd",
             percentile_cont(0.5)  within group (order by c.latency_ms) as "p50LatencyMs",
             percentile_cont(0.95) within group (order by c.latency_ms) as "p95LatencyMs"
      from llm_calls c left join users u on u.id = c.user_id
      where c.created_at > now() - make_interval(hours => ${sinceHours})
      group by u.username
      order by "costUsd" desc`;
  }

  byModel(sinceHours: number): Promise<UsageRow[]> {
    return this.prisma.$queryRaw<UsageRow[]>`
      select c.provider || '/' || c.model                           as "key",
             count(*)::int                                          as "calls",
             coalesce(sum(c.input_tokens), 0)::int                  as "inputTokens",
             coalesce(sum(c.output_tokens), 0)::int                 as "outputTokens",
             coalesce(sum(c.cost_usd), 0)::float8                   as "costUsd",
             percentile_cont(0.5)  within group (order by c.latency_ms) as "p50LatencyMs",
             percentile_cont(0.95) within group (order by c.latency_ms) as "p95LatencyMs"
      from llm_calls c
      where c.created_at > now() - make_interval(hours => ${sinceHours})
      group by c.provider, c.model
      order by "costUsd" desc`;
  }
}
