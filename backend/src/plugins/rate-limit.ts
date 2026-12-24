/**
 * Rate limiting per action class, per IP and per account, with a sliding window (T-804, ADR-026 point 3,
 * TD-035). Replaces @fastify/rate-limit.
 *
 * - The class comes from the route config (`config: { rateClass: 'trade' }`), otherwise `read`; `none`
 *   exempts a route (health check).
 * - The IP check runs in `onRequest`, before authentication, so that requests without a valid token are
 *   limited too. IPv6 counts per /64 (ipKey).
 * - The account check runs in `preHandler`, after authentication (`request.user.pid`).
 * - On a rejection: 429 with `Retry-After` in whole seconds and `{ error: { code: 'RATE_LIMITED',
 *   details: { action, scope, retryAfterSeconds } } }`. No RateLimit-* headers (Agent 1): a client
 *   cannot read its exact remaining budget.
 */
import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../lib/errors.js';
import type { RateLimitConfig, RateRule, RouteRateClass } from '../lib/rate-limit/config.js';
import { ipKey } from '../lib/rate-limit/ip.js';
import type { RateLimitStore } from '../lib/rate-limit/store.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Rate limit class of the route (T-804); default `read`. */
    rateClass?: RouteRateClass;
  }
}

export interface RateLimitPluginOptions {
  readonly enabled: boolean;
  readonly rules: RateLimitConfig;
  readonly store: RateLimitStore;
  /** Clock for tests; default Date.now. */
  readonly now?: () => number;
}

export default fp<RateLimitPluginOptions>(
  async (app, opts) => {
    if (!opts.enabled) return;
    const now = opts.now ?? Date.now;
    // Expired keys (client IPs, account ids) leave the memory within a minute (data minimisation).
    const sweeper = setInterval(() => opts.store.sweep(now()), 60_000);
    sweeper.unref();
    app.addHook('onClose', async () => clearInterval(sweeper));
    const classOf = (request: FastifyRequest) => request.routeOptions.config?.rateClass ?? 'read';

    const check = (
      reply: FastifyReply,
      cls: string,
      scope: 'ip' | 'account',
      key: string,
      rule: RateRule,
    ) => {
      const r = opts.store.hit(`${cls}:${scope}:${key}`, rule.limit, rule.windowMs, now());
      if (r.allowed) return;
      const retryAfterSeconds = Math.max(1, Math.ceil(r.retryAfterMs / 1000));
      reply.header('retry-after', String(retryAfterSeconds));
      throw new AppError(429, 'RATE_LIMITED', `Too many requests; retry in ${retryAfterSeconds} s`, {
        action: cls,
        scope,
        retryAfterSeconds,
      });
    };

    app.addHook('onRequest', async (request, reply) => {
      const cls = classOf(request);
      if (cls === 'none') return;
      check(reply, cls, 'ip', ipKey(request.ip), opts.rules[cls].ip);
    });

    app.addHook('preHandler', async (request, reply) => {
      const cls = classOf(request);
      if (cls === 'none') return;
      const rule = opts.rules[cls].account;
      const pid = (request.user as { pid?: string } | null | undefined)?.pid;
      if (rule && pid) check(reply, cls, 'account', pid, rule);
    });
  },
  { name: 'rate-limit' },
);
