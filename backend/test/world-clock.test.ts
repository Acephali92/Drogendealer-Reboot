import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  DEV_FINGERPRINT_SECRET,
  DEV_GAME_SEED,
  DEV_WORLD_EPOCH,
  JWT_SECRET_PLACEHOLDER,
  loadEnv,
} from '../src/config/env.js';
import { createTickClock, markets, marketTick, type MarketTickState } from '../src/domain/index.js';
import { syncCatalog } from '../src/modules/catalog/catalog.js';
import { exactFloat } from '../src/lib/float.js';
import { bookMoney } from '../src/modules/money/ledger.js';
import { setMarketChangeContext } from '../src/modules/world/market-journal.js';
import {
  bootstrapWorld,
  currentTick,
  initMarkets,
  processTick,
  readMarketStates,
  runDueTicks,
  startTickScheduler,
  WorldMismatchError,
  assertDatabaseUtc,
  DatabaseTimeZoneError,
  type WorldRuntime,
} from '../src/modules/world/world-clock.js';
import { withUtcSession } from '../src/plugins/prisma.js';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createCity, createCommodity, createUser, inJournal, setMarket } from './fixtures.js';
import { PARAMETERS_TOML } from './domain/golden.js';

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

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** A runtime with its own seed and clock (processTick only uses the seed and the parameter version). */
function runtime(over: Partial<WorldRuntime> = {}): WorldRuntime {
  return { ...app.world, ...over };
}

async function oneMarket(stock?: number) {
  const city = await createCity(app, 'berlin');
  const commodity = await createCommodity(app, 'gras');
  return setMarket(app, city.id, commodity.id, stock);
}

describe('configuration (TD-023)', () => {
  // A strong secret, so that production checks only fail for the setting under test (T-111).
  const base = { DATABASE_URL: 'postgresql://x', JWT_SECRET: randomBytes(32).toString('hex') };

  it('requires WORLD_EPOCH and GAME_SEED in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/WORLD_EPOCH: required in production/);
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', WORLD_EPOCH: DEV_WORLD_EPOCH })).toThrow(
      /GAME_SEED: required in production/,
    );
    // T-605: the HMAC key of the IP/User-Agent fingerprints is required as well.
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', WORLD_EPOCH: DEV_WORLD_EPOCH, GAME_SEED: 'x'.repeat(40) }),
    ).toThrow(/FINGERPRINT_SECRET: required in production/);
    expect(() => loadEnv({ ...base, FINGERPRINT_SECRET: 'too-short' })).toThrow(/FINGERPRINT_SECRET/);
    expect(() => loadEnv({ ...base, GAME_SEED: 'too-short' })).toThrow(/GAME_SEED/);
    expect(() => loadEnv({ ...base, WORLD_EPOCH: 'yesterday' })).toThrow(/WORLD_EPOCH/);
  });

  it('refuses the development tools in production (TD-028)', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      WORLD_EPOCH: DEV_WORLD_EPOCH,
      GAME_SEED: 'x'.repeat(40),
      FINGERPRINT_SECRET: 'f'.repeat(40),
    };
    expect(loadEnv(prod).DEV_TOOLS).toBe('off');
    expect(() => loadEnv({ ...prod, DEV_TOOLS: 'on' })).toThrow(/DEV_TOOLS: must be off in production/);
    expect(loadEnv({ ...base, DEV_TOOLS: 'on' }).DEV_TOOLS).toBe('on');
  });

  it('refuses the .env.example placeholder and weak JWT secrets in production only (T-111)', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      WORLD_EPOCH: DEV_WORLD_EPOCH,
      GAME_SEED: 's'.repeat(40),
      FINGERPRINT_SECRET: 'f'.repeat(40),
    };
    const weak = /JWT_SECRET: placeholder or weak secret in production/;
    const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    expect(example).toContain(`JWT_SECRET=${JWT_SECRET_PLACEHOLDER}\n`);
    for (const secret of [
      JWT_SECRET_PLACEHOLDER,
      `prod-${JWT_SECRET_PLACEHOLDER}`,
      'CHANGE-ME-0123456789abcdefghijklmnopqrstuvwxyz',
      'x'.repeat(40),
      'ab'.repeat(32),
    ]) {
      expect(() => loadEnv({ ...prod, JWT_SECRET: secret })).toThrow(weak);
    }
    for (let i = 0; i < 20; i++) {
      const secret = randomBytes(32).toString('hex');
      expect(loadEnv({ ...prod, JWT_SECRET: secret }).JWT_SECRET).toBe(secret);
    }
    expect(loadEnv({ ...base, JWT_SECRET: JWT_SECRET_PLACEHOLDER }).JWT_SECRET).toBe(JWT_SECRET_PLACEHOLDER);
    expect(loadEnv({ ...base, NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40) }).NODE_ENV).toBe('test');
  });

  it('falls back to marked development defaults outside production', () => {
    const env = loadEnv({ ...base, NODE_ENV: 'development' });
    expect(env).toMatchObject({
      WORLD_EPOCH: DEV_WORLD_EPOCH,
      GAME_SEED: DEV_GAME_SEED,
      FINGERPRINT_SECRET: DEV_FINGERPRINT_SECRET,
      TICK_SCHEDULER: 'on',
    });
    expect(env.devDefaults).toEqual(['WORLD_EPOCH', 'GAME_SEED', 'FINGERPRINT_SECRET']);
    const real = loadEnv({
      ...base,
      WORLD_EPOCH: '2027-03-01T00:00:00Z',
      GAME_SEED: 's'.repeat(40),
      FINGERPRINT_SECRET: 'f'.repeat(40),
    });
    expect(real.devDefaults).toEqual([]);
  });
});

describe('world bootstrap (ADR-016)', () => {
  it('stores the world once and refuses another epoch or seed', async () => {
    const world = await app.prisma.world.findUniqueOrThrow({ where: { id: 1 } });
    expect(world.epochMs).toBe(BigInt(Date.parse(DEV_WORLD_EPOCH)));
    expect(world.seedFingerprint).toBe(sha256(DEV_GAME_SEED));
    expect(world.seedFingerprint).not.toContain(DEV_GAME_SEED);

    const opts = {
      params: app.gameParams,
      parameterText: PARAMETERS_TOML,
      epochMs: Date.parse(DEV_WORLD_EPOCH),
    };
    await expect(bootstrapWorld(app.prisma, { ...opts, seed: DEV_GAME_SEED })).resolves.toMatchObject({
      seedFingerprint: world.seedFingerprint,
    });
    await expect(
      bootstrapWorld(app.prisma, { ...opts, epochMs: opts.epochMs + 1, seed: DEV_GAME_SEED }),
    ).rejects.toThrow(WorldMismatchError);
    await expect(
      bootstrapWorld(app.prisma, { ...opts, seed: 'another-seed-of-sufficient-length-123' }),
    ).rejects.toThrow(/GAME_SEED differs/);
    await expect(app.prisma.world.update({ where: { id: 1 }, data: { epochMs: 0n } })).rejects.toThrow(
      /append-only/,
    );
  });

  it('pins every database session to UTC, even against a time zone in DATABASE_URL (T-134)', async () => {
    expect(withUtcSession('postgresql://u:p@db:5432/x?schema=public')).toBe(
      'postgresql://u:p@db:5432/x?schema=public&options=-c%20timezone%3DUTC',
    );
    const base = process.env.TEST_DATABASE_URL!;
    const berlin = `${base}${base.includes('?') ? '&' : '?'}options=${encodeURIComponent('-c timezone=Europe/Berlin')}`;
    expect(decodeURIComponent(new URL(withUtcSession(berlin)).search)).toContain(
      'options=-c timezone=Europe/Berlin -c timezone=UTC',
    );
    // A whole app on that URL: the plugin overrides Berlin, the startup check passes.
    const other = await createTestApp({ DATABASE_URL: berlin });
    try {
      const [row] = await other.prisma.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`;
      expect(row?.TimeZone).toBe('UTC');
    } finally {
      await other.close();
    }
  });

  it('refuses to start unless the database session runs in UTC (T-133, TD-032)', async () => {
    await expect(assertDatabaseUtc(app.prisma)).resolves.toBeUndefined();
    await expect(
      app.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TimeZone = 'Europe/Berlin'`;
        await assertDatabaseUtc(tx);
      }),
    ).rejects.toThrow(DatabaseTimeZoneError);
  });

  it('stores the loaded parameters.toml as a ParameterSet (hash of the exact text)', async () => {
    expect(app.world.parameterSetHash).toBe(sha256(PARAMETERS_TOML));
    const set = await app.prisma.parameterSet.findUniqueOrThrow({
      where: { hash: app.world.parameterSetHash },
    });
    expect(set).toMatchObject({ version: app.gameParams.meta.version, content: PARAMETERS_TOML });
  });

  it('creates every missing market of parameters.toml once at its target stock (INITIAL, tick 0)', async () => {
    await syncCatalog(app.prisma, app.gameParams);
    const kept = await oneMarket(123);
    const expected = markets(app.gameParams, 'all').length;

    expect(await initMarkets(app.prisma, app.gameParams)).toBe(expected - 1);
    expect(await initMarkets(app.prisma, app.gameParams)).toBe(0);
    expect(await app.prisma.marketState.count()).toBe(expected);
    expect((await app.prisma.marketState.findUniqueOrThrow({ where: { id: kept.id } })).stock).toBe(123);

    const initial = await app.prisma.marketStateChange.findMany({ where: { cause: 'INITIAL' } });
    expect(initial).toHaveLength(expected);
    expect(new Set(initial.map((r) => r.tick))).toEqual(new Set([0]));
  });
});

describe('processTick (T-104)', () => {
  it('rejects tick 0 and processes every tick exactly once', async () => {
    await oneMarket();
    await expect(processTick(app.prisma, app.gameParams, app.world, 0)).rejects.toThrow(RangeError);
    expect(await processTick(app.prisma, app.gameParams, app.world, 5)).toBe(true);
    expect(await processTick(app.prisma, app.gameParams, app.world, 5)).toBe(false);

    const tick = await app.prisma.worldTick.findUniqueOrThrow({ where: { tick: 5 } });
    expect(tick.finishedAt).not.toBeNull();
    expect(tick.parameterSetHash).toBe(app.world.parameterSetHash);
    const rows = await app.prisma.marketStateChange.findMany({ where: { tick: 5 } });
    expect(rows.map((r) => r.cause)).toEqual(['TICK']);
    expect(rows[0]!.detail).toEqual({
      S_before: expect.any(Number),
      S_target: expect.any(Number),
      x_before: 0,
      z: expect.any(Number),
      x_after: expect.any(Number),
    });
  });

  it('runs concurrently started ticks only once (advisory lock + primary key)', async () => {
    await oneMarket();
    const results = await Promise.all([
      processTick(app.prisma, app.gameParams, app.world, 9),
      processTick(app.prisma, app.gameParams, app.world, 9),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await app.prisma.marketStateChange.count({ where: { tick: 9 } })).toBe(1);
  });

  it('follows the pure marketTick trajectory exactly, journals events as EVENT and ends them', async () => {
    // Seed and market of the golden trajectory: in berlin/gras a "party" starts at tick 119.
    const world = runtime({ seed: 'golden-tick' });
    const start = await oneMarket();
    let expected: MarketTickState = { stock: start.stock, noise: 0, activeEvent: null, eventTicksLeft: 0 };
    for (let t = 1; t <= 200; t++) {
      await processTick(app.prisma, app.gameParams, world, t);
      const { price: _price, ...next } = marketTick(
        app.gameParams,
        world.seed,
        t,
        'berlin',
        'gras',
        expected,
      );
      expected = next;
    }
    // Read raw: Prisma model reads round floats (TD-023).
    const [state] = await readMarketStates(app.prisma);
    expect({
      stock: state!.stock,
      noise: state!.noise,
      activeEvent: state!.activeEvent,
      eventTicksLeft: state!.eventTicksLeft,
    }).toEqual(expected);

    const events = await app.prisma.marketStateChange.findMany({
      where: { cause: 'EVENT' },
      orderBy: { seq: 'asc' },
    });
    expect(events.length).toBeGreaterThan(0);
    const party = events[0]!;
    expect(party).toMatchObject({ newEvent: 'party', tick: 119 });
    expect(party.detail).toEqual({
      event: 'party',
      u: expect.any(Number),
      shock: app.gameParams.events.party!.stock_shock,
      duration: app.gameParams.events.party!.duration,
    });
    // The TICK row of the same tick follows the EVENT row; the event ends after its duration.
    const sameTick = await app.prisma.marketStateChange.findMany({
      where: { tick: 119 },
      orderBy: { seq: 'asc' },
    });
    expect(sameTick.map((r) => r.cause)).toEqual(['EVENT', 'TICK']);
    const end = await app.prisma.marketStateChange.findFirstOrThrow({
      where: { oldEvent: 'party', newEvent: null },
    });
    expect(end.tick).toBe(119 + app.gameParams.events.party!.duration - 1);
    // Version chain stays gapless over all rows.
    const versions = (await app.prisma.marketStateChange.findMany({ orderBy: { seq: 'asc' } })).map(
      (r) => r.version,
    );
    expect(versions).toEqual(versions.map((_, i) => i + 1));
  }, 60_000);

  it('player actions between ticks carry the last started tick', async () => {
    await processTick(app.prisma, app.gameParams, app.world, 7);
    expect(await currentTick(app.prisma)).toBe(7);
    const user = await createUser(app);
    const start = await app.prisma.moneyTransaction.findFirstOrThrow({ where: { playerId: user.playerId } });
    expect(start.tick).toBe(7);
  });

  it('refuses journal rows for ticks that never started and protects WorldTick', async () => {
    const user = await createUser(app);
    await expect(
      inJournal(
        app,
        (tx) => bookMoney(tx, { playerId: user.playerId, account: 'CASH', amount: 1n, reason: 'ADMIN' }),
        {
          tick: 999,
        },
      ),
    ).rejects.toThrow(/tick_fkey|Foreign key/);
    await processTick(app.prisma, app.gameParams, app.world, 3);
    await expect(
      app.prisma.worldTick.update({ where: { tick: 3 }, data: { finishedAt: new Date() } }),
    ).rejects.toThrow(/only finishedAt may be set, once/);
    await expect(app.prisma.worldTick.delete({ where: { tick: 3 } })).rejects.toThrow(/cannot be deleted/);
  });
});

describe('exact floats (TD-023)', () => {
  it('writes and reads game-state floats bit-exactly, unlike Prisma model parameters', async () => {
    const v = 10477.376814272295; // needs 17 significant digits
    const row = await oneMarket();
    await inJournal(app, async (tx) => {
      await setMarketChangeContext(tx, { cause: 'ADMIN' });
      await tx.$executeRaw`UPDATE "MarketState" SET "stock" = ${exactFloat(v)} WHERE "id" = ${row.id}`;
    });
    expect((await readMarketStates(app.prisma))[0]!.stock).toBe(v);
    // The documented Prisma 6 behaviour this works around: model reads round to ~16 digits.
    const viaModel = (await app.prisma.marketState.findUniqueOrThrow({ where: { id: row.id } })).stock;
    expect(Math.abs(viaModel - v)).toBeLessThan(1e-9);
    expect(() => exactFloat(Number.NaN)).toThrow(RangeError);
  });
});

describe('catch-up and scheduler', () => {
  const len = 600_000;

  it('starts at the current tick in a fresh world and catches up every missed tick in order', async () => {
    await oneMarket();
    const now = Date.now();
    const world = runtime({ clock: createTickClock(now - Math.round(5.5 * len), len) });
    expect(await runDueTicks(app.prisma, app.gameParams, world, now)).toEqual([5]);
    expect(await runDueTicks(app.prisma, app.gameParams, world, now)).toEqual([]);
    expect(await runDueTicks(app.prisma, app.gameParams, world, now + 3 * len)).toEqual([6, 7, 8]);
    expect(await runDueTicks(app.prisma, app.gameParams, world, now - 10 * len)).toEqual([]); // before epoch
  });

  it('processes ticks in the background and stops cleanly', async () => {
    await oneMarket();
    const world = runtime({ clock: createTickClock(Date.now() - 250, 100) });
    const scheduler = startTickScheduler(app.prisma, app.gameParams, world, app.log);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await scheduler.stop();
    const processed = await app.prisma.worldTick.count({ where: { tick: { gt: 0 } } });
    expect(processed).toBeGreaterThanOrEqual(3);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await app.prisma.worldTick.count({ where: { tick: { gt: 0 } } })).toBe(processed);
  });
});

describe('GET /api/v1/world/clock', () => {
  it('returns the current tick and the next tick boundary', async () => {
    const user = await createUser(app);
    await processTick(app.prisma, app.gameParams, app.world, 2);
    const res = await app.inject({ method: 'GET', url: '/api/v1/world/clock', headers: auth(user.token) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const { tick_minutes } = app.gameParams.meta;
    expect(body).toMatchObject({ tick: expect.any(Number), lastProcessedTick: 2, tickMinutes: tick_minutes });
    expect(Date.parse(body.nextTickAt)).toBeGreaterThan(Date.now());
    expect(Date.parse(body.nextTickAt) - Date.parse(body.tickStartedAt)).toBe(tick_minutes * 60_000);
  });
});
