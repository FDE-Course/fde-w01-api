import { ServiceUnavailableException } from '@nestjs/common';

/**
 * 503 when a backing service we MUST have (Redis) is down:
 *   { "error": "dependency_unavailable" }
 * Distinct from 502/504, which mean "the LLM provider failed".
 */
export class DependencyUnavailableException extends ServiceUnavailableException {
  constructor(dependency: 'redis' | 'postgres') {
    super({ error: 'dependency_unavailable', error_description: `${dependency} is unavailable` });
  }
}
