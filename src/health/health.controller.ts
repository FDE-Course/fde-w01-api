import { Controller, Get, Inject } from '@nestjs/common';
import { LLM_PROVIDER, type LlmProvider } from '../llm/llm-provider.interface';

/**
 * GET /health — public liveness check.
 * Load balancers / Kubernetes probes hit this; it must be cheap and never block.
 * (Remember this endpoint: the event-loop-blocking demo measures its latency.)
 */
@Controller('health')
export class HealthController {
  // Constructor injection: Nest sees the @Inject token and hands us the provider
  // instance built by the factory in llm.module.ts.
  constructor(@Inject(LLM_PROVIDER) private readonly llm: LlmProvider) {}

  @Get()
  check() {
    return {
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      provider: this.llm.name,
    };
  }
}
