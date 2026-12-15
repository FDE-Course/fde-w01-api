import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { UpstreamError } from '../llm/upstream.error';

/**
 * An EXCEPTION FILTER turns a thrown error into an HTTP response.
 * Services throw domain errors (UpstreamError) without knowing about HTTP;
 * this one place decides status codes and headers.
 *
 *   timeout       → 504 Gateway Timeout   (we waited, upstream never answered)
 *   rate_limited  → 429 + Retry-After     (tell the client when to try again)
 *   anything else → 502 Bad Gateway       (upstream answered, but badly)
 */
@Catch(UpstreamError)
export class UpstreamErrorFilter implements ExceptionFilter {
  catch(err: UpstreamError, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (err.kind === 'timeout') {
      res.status(504).json({ error: 'upstream_timeout', provider: err.provider });
      return;
    }
    if (err.kind === 'rate_limited') {
      if (err.retryAfter) res.setHeader('Retry-After', err.retryAfter);
      res.status(429).json({ error: 'rate_limited', provider: err.provider });
      return;
    }
    // Never echo the upstream body: it can contain request details or key hints.
    res.status(502).json({ error: 'upstream_error', provider: err.provider });
  }
}
