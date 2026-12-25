/**
 * Retention periods for IP address and User-Agent, CommandLog after 7 days (T-605, ADR-015 addendum
 * 2026-12-10, ADR-026, TD-037). Ports the DB reviewer's self-test (docs/database/proposals/
 * t605-selftest.sql) and checks the backend side: fingerprints at login, the hourly job, the export.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { DEV_FINGERPRINT_SECRET } from '../src/config/env.js';
import { ipFingerprint, userAgentFingerprint } from '../src/lib/fingerprint.js';
import { runMaintenance, startMaintenance } from '../src/modules/maintenance/maintenance.js';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createUser, TEST_PASSWORD } from './fixtures.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await truncateAll(app);
});

const DAY = 24 * 3_600_000;
const T0 = Date.UTC(2027, 0, 1, 12);
const at = (days: number) => new Date(T0 + days * DAY);
const hash = (text: string) => ipFingerprint(DEV_FINGERPRINT_SECRET, text);

const login = (username: string, remoteAddress: string, userAgent = 'Firefox') =>
  app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    remoteAddress,
    headers: { 'user-agent': userAgent },
    payload: { login: username, password: TEST_PASSWORD },
  });

async function tokens(userId: string) {
  return app.prisma.refreshToken.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    select: { ip: true, userAgent: true, ipHash: true, userAgentHash: true },
  });
}

async function violations(now: Date) {
  return app.prisma.$queryRaw<{ check_name: string }[]>`
    SELECT check_name FROM network_retention_violations(${now}::timestamp)`;
}

describe('fingerprints at login (T-605)', () => {
  it('stores plain text together with the HMAC; IPv6 counts per /64; another key gives another hash', async () => {
    const u = await createUser(app, 'anna');
    expect((await login('anna', '203.0.113.7')).statusCode).toBe(200);
    expect((await login('anna', '2001:db8:1:2::5', 'Chrome')).statusCode).toBe(200);
    expect((await login('anna', '2001:db8:1:2:ffff::9', 'Chrome')).statusCode).toBe(200);
    const [, v4, v6a, v6b] = await tokens(u.userId); // the first one is from the registration
    expect(v4).toEqual({
      ip: '203.0.113.7',
      userAgent: 'Firefox',
      ipHash: hash('203.0.113.7'),
      userAgentHash: userAgentFingerprint(DEV_FINGERPRINT_SECRET, 'Firefox'),
    });
    expect(v4!.ipHash).toMatch(/^[0-9a-f]{64}$/);
    // Two addresses of the same /64: same fingerprint, plain text stays exact.
    expect(v6a!.ip).toBe('2001:db8:1:2::5');
    expect(v6a!.ipHash).toBe(v6b!.ipHash);
    expect(v6a!.ipHash).not.toBe(v4!.ipHash);
    expect(ipFingerprint('another-secret-of-sufficient-length-123', '203.0.113.7')).not.toBe(v4!.ipHash);
  });

  it('refuses plain text without a hash and malformed hashes (CHECK)', async () => {
    const u = await createUser(app);
    await expect(
      app.prisma.$executeRaw`
        INSERT INTO "RefreshToken" ("id", "userId", "tokenHash", "expiresAt", "ip")
        VALUES ('r_x', ${u.userId}, 'tx', now(), '1.2.3.4')`,
    ).rejects.toThrow(/RefreshToken_plain_needs_hash/);
    await expect(
      app.prisma.$executeRaw`
        INSERT INTO "RefreshToken" ("id", "userId", "tokenHash", "expiresAt", "ipHash")
        VALUES ('r_y', ${u.userId}, 'ty', now(), 'ABC')`,
    ).rejects.toThrow(/RefreshToken_ipHash_format/);
  });
});

describe('retention jobs (purge_network_data, purge_command_log)', () => {
  it('plain text after 7 days, hashes after 30, long-expired tokens; the shared-IP view only via the hash', async () => {
    const a = await createUser(app, 'anna');
    const b = await createUser(app, 'bert');
    await app.prisma.refreshToken.deleteMany({});
    const row = (id: string, userId: string, ua: string, created: number, expires: number) =>
      app.prisma.refreshToken.create({
        data: {
          id,
          userId,
          tokenHash: id,
          expiresAt: at(expires),
          createdAt: at(created),
          ip: '203.0.113.7',
          userAgent: ua,
          ipHash: hash('203.0.113.7'),
          userAgentHash: userAgentFingerprint(DEV_FINGERPRINT_SECRET, ua),
        },
      });
    await row('r_old', a.userId, 'Firefox', 0, 30);
    await row('r_mid', a.userId, 'Firefox', 7, 37);
    await row('r_new', b.userId, 'Chrome', 14, 44);
    const shared = async () =>
      app.prisma.$queryRaw<{ accounts: bigint }[]>`SELECT "accounts" FROM "SharedIpCandidate"`;
    expect((await shared())[0]?.accounts).toBe(2n);

    // Day 15: r_old and r_mid are older than 7 days.
    expect(await violations(at(15))).toHaveLength(2);
    expect(await runMaintenance(app.prisma, at(15).getTime())).toEqual({
      plainCleared: 2,
      hashesCleared: 0,
      tokensDeleted: 0,
      commandsDeleted: 0,
    });
    const old = await app.prisma.refreshToken.findUniqueOrThrow({ where: { id: 'r_old' } });
    expect(old).toMatchObject({ ip: null, userAgent: null, ipHash: hash('203.0.113.7') });
    expect((await app.prisma.refreshToken.findUniqueOrThrow({ where: { id: 'r_new' } })).ip).toBe(
      '203.0.113.7',
    );
    expect(await violations(at(15))).toEqual([]);

    // Day 35: r_old's hash is older than 30 days; the link stays visible via r_mid and r_new.
    expect((await runMaintenance(app.prisma, at(35).getTime())).hashesCleared).toBe(1);
    expect((await shared())[0]?.accounts).toBe(2n);

    // Day 63: r_old expired more than 30 days ago and is deleted; no link remains.
    const end = await runMaintenance(app.prisma, at(63).getTime());
    expect(end.tokensDeleted).toBe(1);
    expect(await shared()).toEqual([]);
    expect(await violations(at(63))).toEqual([]);
  });

  it('deletes CommandLog rows after 7 days and keeps younger ones', async () => {
    const u = await createUser(app);
    const now = Date.now();
    for (const [key, days] of [
      ['old', 8],
      ['young', 6],
    ] as const) {
      await app.prisma.commandLog.create({
        data: {
          playerId: u.playerId,
          idempotencyKey: key,
          command: 'POST /trade',
          requestHash: '0'.repeat(64),
          statusCode: 200,
          response: {},
          tick: 0,
          createdAt: new Date(now - days * DAY),
        },
      });
    }
    expect((await violations(new Date(now))).map((v) => v.check_name)).toEqual(['T-1 command_log_expired']);
    expect((await runMaintenance(app.prisma)).commandsDeleted).toBe(1);
    const left = await app.prisma.commandLog.findMany({ select: { idempotencyKey: true } });
    expect(left).toEqual([{ idempotencyKey: 'young' }]);
  });

  it('the job runs once at start and then per interval; stop() ends it', async () => {
    const logged: unknown[] = [];
    const log = { info: (o: unknown) => logged.push(o), error: (o: unknown) => logged.push(o) };
    const job = startMaintenance(app.prisma, log as never, 60_000);
    for (let i = 0; i < 50 && logged.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    job.stop();
    expect(logged[0]).toEqual({ plainCleared: 0, hashesCleared: 0, tokensDeleted: 0, commandsDeleted: 0 });
  });
});

describe('account deletion and export (ADR-015, ADR-017)', () => {
  it('exports the fingerprints of the own sessions; deleting the account removes plain text and hashes at once', async () => {
    const u = await createUser(app, 'anna');
    const res = await app.inject({ method: 'GET', url: '/api/v1/players/me/export', headers: auth(u.token) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.formatVersion).toBe(7);
    expect(body.sessions[0]).toMatchObject({
      ip: expect.any(String),
      ipHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    const del = await app.inject({
      method: 'DELETE',
      url: '/api/v1/players/me',
      headers: auth(u.token),
      payload: { password: TEST_PASSWORD },
    });
    expect(del.statusCode).toBe(204);
    expect(await app.prisma.refreshToken.count({ where: { userId: u.userId } })).toBe(0);
  });
});
