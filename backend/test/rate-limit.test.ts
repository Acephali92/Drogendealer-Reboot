/**
 * Rate limiting in the running server (T-804, ADR-026 point 3, TD-035): 429 with Retry-After and details,
 * classes independent of each other, account and IP scope, limits before authentication, sliding
 * window, exempt health check. Every test starts its own app with small limits (all requests come from
 * one IP); ordinary tests run with RATE_LIMIT=off (test/helpers.ts).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createUser } from './fixtures.js';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(limits: Record<string, string>) {
  app = await createTestApp({ RATE_LIMIT: 'on', ...limits });
  await truncateAll(app);
  return app;
}

const get = (url: string, token?: string) =>
  app!.inject({ method: 'GET', url: `/api/v1${url}`, ...(token ? { headers: auth(token) } : {}) });

describe('rate limiting (T-804)', () => {
  it('answers 429 with Retry-After and details once the account budget of a class is used up', async () => {
    await start({ RATE_LIMIT_TRADE_ACCOUNT: '2/1m', RATE_LIMIT_TRADE_IP: '100/1m' });
    const u = await createUser(app!);
    // Validation errors count as well: the limit applies before the handler.
    const quote = () => get('/cities/berlin/market/quote?side=BUY', u.token);
    expect((await quote()).statusCode).toBe(400);
    expect((await quote()).statusCode).toBe(400);
    const blocked = await quote();
    expect(blocked.statusCode).toBe(429);
    const seconds = Number(blocked.headers['retry-after']);
    expect(Number.isInteger(seconds) && seconds >= 1 && seconds <= 60).toBe(true);
    expect(blocked.json()).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: expect.any(String),
        details: { action: 'trade', scope: 'account', retryAfterSeconds: seconds },
      },
    });
    // No headers that reveal the remaining budget (Agent 1).
    expect(Object.keys(blocked.headers).filter((h) => h.startsWith('ratelimit'))).toEqual([]);
    expect(Object.keys(blocked.headers).filter((h) => h.startsWith('x-ratelimit'))).toEqual([]);

    // Other classes keep their own budget.
    expect((await get('/players/me', u.token)).statusCode).toBe(200);
  });

  it('limits per account and per IP separately', async () => {
    await start({ RATE_LIMIT_LISTS_ACCOUNT: '2/1m', RATE_LIMIT_LISTS_IP: '3/1m' });
    const a = await createUser(app!);
    const b = await createUser(app!);
    expect((await get('/rankings', a.token)).statusCode).toBe(200);
    expect((await get('/rankings', a.token)).statusCode).toBe(200);
    const accountBlocked = await get('/rankings', a.token);
    expect(accountBlocked.statusCode).toBe(429);
    expect(accountBlocked.json().error.details.scope).toBe('account');
    // B still has an account budget; the shared IP has one request left (A's 3rd one was refused by
    // the account check after the IP had counted it, so the IP has now seen 3).
    const ipBlocked = await get('/rankings', b.token);
    expect(ipBlocked.statusCode).toBe(429);
    expect(ipBlocked.json().error.details).toMatchObject({ action: 'lists', scope: 'ip' });
  });

  it('limits requests without a valid token by IP, before authentication', async () => {
    await start({ RATE_LIMIT_READ_IP: '2/1m' });
    expect((await get('/players/me')).statusCode).toBe(401);
    expect((await get('/players/me')).statusCode).toBe(401);
    const blocked = await get('/players/me');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.details).toMatchObject({ action: 'read', scope: 'ip' });
  });

  it('limits register and login by IP only (class auth)', async () => {
    await start({ RATE_LIMIT_AUTH_IP: '1/1m' });
    const login = () =>
      app!.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { login: 'x', password: 'y' } });
    expect((await login()).statusCode).toBe(401);
    const blocked = await app!.inject({ method: 'POST', url: '/api/v1/auth/register', payload: {} });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.details).toMatchObject({ action: 'auth', scope: 'ip' });
  });

  it('slides: once the oldest request leaves the window the next one is allowed', async () => {
    await start({ RATE_LIMIT_READ_ACCOUNT: '1/400ms', RATE_LIMIT_READ_IP: '100/1m' });
    const u = await createUser(app!);
    expect((await get('/players/me', u.token)).statusCode).toBe(200);
    expect((await get('/players/me', u.token)).statusCode).toBe(429);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect((await get('/players/me', u.token)).statusCode).toBe(200);
  });

  it('does not limit the health check', async () => {
    await start({ RATE_LIMIT_READ_IP: '1/1m' });
    for (let i = 0; i < 5; i++) expect((await get('/health')).statusCode).toBe(200);
  });
});
