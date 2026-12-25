/**
 * Rate limiting building blocks without a server (T-804, TD-035): sliding window with a given clock,
 * bounded memory (LRU), IP keys (IPv6 per /64) and the environment rules.
 */
import { describe, expect, it } from 'vitest';
import { parseRateRule, RATE_CLASSES, resolveRateLimits } from '../../src/lib/rate-limit/config.js';
import { ipKey } from '../../src/lib/rate-limit/ip.js';
import { MemoryRateLimitStore } from '../../src/lib/rate-limit/store.js';
import { loadEnv } from '../../src/config/env.js';

describe('sliding window (MemoryRateLimitStore)', () => {
  it('allows `limit` requests per window and says when the next one is allowed', () => {
    const s = new MemoryRateLimitStore(100);
    expect(s.hit('k', 3, 1_000, 0).allowed).toBe(true);
    expect(s.hit('k', 3, 1_000, 200).allowed).toBe(true);
    expect(s.hit('k', 3, 1_000, 400).allowed).toBe(true);
    // Full: the oldest request (t=0) leaves the window at t=1000.
    expect(s.hit('k', 3, 1_000, 700)).toEqual({ allowed: false, retryAfterMs: 300 });
    // Sliding, not fixed: at t=1000 one slot is free again, at t=1001 still only that one.
    expect(s.hit('k', 3, 1_000, 1_000).allowed).toBe(true);
    expect(s.hit('k', 3, 1_000, 1_001)).toEqual({ allowed: false, retryAfterMs: 199 });
    // Rejected requests do not count: after the window everything is free again.
    expect(s.hit('k', 3, 1_000, 2_400).allowed).toBe(true);
  });

  it('keeps keys apart', () => {
    const s = new MemoryRateLimitStore(100);
    expect(s.hit('a', 1, 1_000, 0).allowed).toBe(true);
    expect(s.hit('a', 1, 1_000, 1).allowed).toBe(false);
    expect(s.hit('b', 1, 1_000, 1).allowed).toBe(true);
  });

  it('holds at most maxKeys keys and drops the least recently used (Agent 1, condition 1)', () => {
    const s = new MemoryRateLimitStore(3);
    for (const k of ['a', 'b', 'c']) s.hit(k, 1, 60_000, 0);
    s.hit('a', 1, 60_000, 1); // a is used again (rejected, still "recent")
    s.hit('d', 1, 60_000, 2); // evicts b, the least recently used
    expect(s.size).toBe(3);
    expect(s.hit('a', 1, 60_000, 3).allowed).toBe(false); // a kept its window
    expect(s.hit('b', 1, 60_000, 3).allowed).toBe(true); // b was evicted: fresh window
    for (let i = 0; i < 10_000; i++) s.hit(`ip-${i}`, 1, 60_000, 4);
    expect(s.size).toBe(3);
    expect(() => new MemoryRateLimitStore(0)).toThrow(RangeError);
  });
});

describe('data minimisation (sweep)', () => {
  it('drops keys whose newest request has left the window, keeps the others', () => {
    const s = new MemoryRateLimitStore(100);
    s.hit('ip:a', 5, 60_000, 0);
    s.hit('ip:a', 5, 60_000, 30_000);
    s.hit('ip:b', 5, 1_000, 30_000);
    s.sweep(45_000); // b's window (1 s) has run out, a's newest request is still inside
    expect(s.size).toBe(1);
    s.sweep(89_999);
    expect(s.size).toBe(1);
    s.sweep(90_000); // a's newest request (30 s) leaves its 60-s window
    expect(s.size).toBe(0);
    // A key that comes back starts with a fresh window.
    expect(s.hit('ip:a', 1, 60_000, 90_001).allowed).toBe(true);
  });
});

describe('ipKey (Agent 1, condition 2)', () => {
  it('keeps IPv4 and unwraps IPv4-mapped IPv6', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('::FFFF:203.0.113.7')).toBe('203.0.113.7');
  });

  it('groups IPv6 by /64, whatever the notation', () => {
    const a = ipKey('2001:db8:aa:bb:1:2:3:4');
    expect(a).toBe('2001:db8:aa:bb::/64');
    expect(ipKey('2001:0db8:00aa:00bb:ffff::1')).toBe(a);
    expect(ipKey('2001:db8:aa:bb::')).toBe(a);
    expect(ipKey('[2001:db8:aa:bb::9]')).toBe(a);
    expect(ipKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(ipKey('2001:db8:aa:bc::1')).not.toBe(a); // the neighbouring /64 is another key
    expect(ipKey('::1')).toBe('0:0:0:0::/64');
  });
});

describe('rate rules from the environment', () => {
  it('parses <count>/<window>', () => {
    expect(parseRateRule('30/1m')).toEqual({ limit: 30, windowMs: 60_000 });
    expect(parseRateRule(' 120 / 90s ')).toEqual({ limit: 120, windowMs: 90_000 });
    expect(parseRateRule('5/500ms')).toEqual({ limit: 5, windowMs: 500 });
    expect(parseRateRule('2/1h')).toEqual({ limit: 2, windowMs: 3_600_000 });
    for (const bad of ['', '30', '0/1m', '3/0s', '3/1d', 'x/1m', '-1/1m'])
      expect(parseRateRule(bad)).toBeNull();
  });

  it('defaults for every class, overrides per class and scope, errors collected', () => {
    const d = resolveRateLimits({}, { authPerMinute: 20, accountPerMinute: 5 });
    expect(d.problems).toEqual([]);
    expect(Object.keys(d.config).sort()).toEqual([...RATE_CLASSES].sort());
    expect(d.config.auth).toEqual({ account: null, ip: { limit: 20, windowMs: 60_000 } });
    expect(d.config.account.account).toEqual({ limit: 5, windowMs: 60_000 });
    // IP limits are generous: a multiple of the account limit.
    for (const c of RATE_CLASSES.filter((x) => x !== 'auth')) {
      expect(d.config[c].ip.limit).toBeGreaterThan(d.config[c].account!.limit);
    }
    const o = resolveRateLimits(
      { RATE_LIMIT_TRADE_ACCOUNT: '7/10s', RATE_LIMIT_AUTH_IP: '3/1m', RATE_LIMIT_READ_IP: 'many' },
      { authPerMinute: 20, accountPerMinute: 5 },
    );
    expect(o.config.trade.account).toEqual({ limit: 7, windowMs: 10_000 });
    expect(o.config.auth.ip).toEqual({ limit: 3, windowMs: 60_000 });
    expect(o.problems).toEqual([expect.stringContaining('RATE_LIMIT_READ_IP')]);
  });

  it('loadEnv refuses invalid rules and RATE_LIMIT=off in production', () => {
    const base = {
      DATABASE_URL: 'postgresql://x',
      JWT_SECRET: 'a-test-secret-that-is-long-enough-1234567890',
    };
    expect(() => loadEnv({ ...base, RATE_LIMIT_TRADE_IP: '1/x' })).toThrow(/RATE_LIMIT_TRADE_IP/);
    expect(loadEnv({ ...base, RATE_LIMIT: 'off' }).RATE_LIMIT).toBe('off');
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        RATE_LIMIT: 'off',
        WORLD_EPOCH: '2027-01-01T00:00:00Z',
        GAME_SEED: 'a-production-seed-that-is-long-enough-123',
        FINGERPRINT_SECRET: 'a-production-fingerprint-key-long-enough-1',
        JWT_SECRET: 'Zq8#kLm2!vRt7@pXw4$nBc9%hGd5^sJf',
      }),
    ).toThrow(/RATE_LIMIT: must be on in production/);
  });
});
