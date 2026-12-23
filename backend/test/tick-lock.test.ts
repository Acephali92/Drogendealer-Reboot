/**
 * Tick lock (T-134, TD-033): player actions take the advisory tick lock shared, the tick job exclusively,
 * both as their first lock. Without it trade (Player → MarketState) and the tick job (MarketState →
 * Player via papers: bookMoney, addHeat) deadlock (40P01, DB review 2026-12-15).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { uniform, xpForLevel } from '../src/domain/index.js';
import { runCommand } from '../src/modules/command/command-log.js';
import { lockTickExclusive, TICK_LOCK_KEY } from '../src/modules/world/tick-lock.js';
import { processTick, type WorldRuntime } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createCity, createCommodity, createUser, setMarket, setMoney, startTick } from './fixtures.js';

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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 'done' if the promise settles within `ms`, otherwise 'pending' (the promise keeps running). */
const within = (p: Promise<unknown>, ms: number) =>
  Promise.race([p.then(() => 'done' as const), sleep(ms).then(() => 'pending' as const)]);

/** Modes in which any backend holds (granted) the tick lock. */
async function tickLockModes(): Promise<string[]> {
  const rows = await app.prisma.$queryRaw<{ mode: string }[]>`
    SELECT mode FROM pg_locks
    WHERE locktype = 'advisory' AND classid = 0 AND objid::bigint = ${TICK_LOCK_KEY} AND granted`;
  return rows.map((r) => r.mode).sort();
}

async function waitFor(check: () => Promise<boolean>, ms = 3_000) {
  for (const start = Date.now(); Date.now() - start < ms; await sleep(10)) if (await check()) return;
  throw new Error('condition not reached');
}

/** A gate: `open()` releases everyone awaiting `passed`. */
function gate() {
  let open!: () => void;
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { open, passed };
}

const command = (run: () => Promise<unknown>) =>
  runCommand(app.prisma, { playerId: 'test', command: 'TEST', key: undefined, body: {} }, async () => {
    await run();
    return { statusCode: 200, body: {} };
  });

describe('tick lock (T-134)', () => {
  it('every player action holds the tick lock shared in its own transaction', async () => {
    const res = await runCommand(
      app.prisma,
      { playerId: 'test', command: 'TEST', key: undefined, body: {} },
      async (tx) => {
        const rows = await tx.$queryRaw<{ mode: string }[]>`
          SELECT mode FROM pg_locks
          WHERE locktype = 'advisory' AND classid = 0 AND objid::bigint = ${TICK_LOCK_KEY}
            AND pid = pg_backend_pid() AND granted`;
        return { statusCode: 200, body: rows.map((r) => r.mode) };
      },
    );
    expect(res.body).toEqual(['ShareLock']);
  });

  it('a tick waits for running player actions; player actions run side by side', async () => {
    const g = gate();
    const first = command(() => g.passed);
    const second = command(() => g.passed);
    // Both actions hold the lock at the same time (shared).
    await waitFor(async () => (await tickLockModes()).length === 2);
    expect(await tickLockModes()).toEqual(['ShareLock', 'ShareLock']);

    const tick = processTick(app.prisma, app.gameParams, app.world, 1);
    expect(await within(tick, 300)).toBe('pending');
    expect(await app.prisma.worldTick.findUnique({ where: { tick: 1 } })).toBeNull();

    g.open();
    await Promise.all([first, second]);
    expect(await tick).toBe(true);
  });

  it('a player action waits while a tick holds the lock', async () => {
    const g = gate();
    const tick = app.prisma.$transaction(async (tx) => {
      await lockTickExclusive(tx);
      await g.passed;
    });
    await waitFor(async () => (await tickLockModes()).includes('ExclusiveLock'));

    const action = command(async () => undefined);
    expect(await within(action, 300)).toBe('pending');

    g.open();
    await tick;
    await expect(action).resolves.toMatchObject({ statusCode: 200 });
  });

  it('trade in parallel with day-start ticks with "Papers" (bookMoney, addHeat): no deadlock', async () => {
    const p = app.gameParams;
    const w4 = p.laundering.tiers.foundation;
    const day = p.meta.ticks_per_day;
    const u = await createUser(app);
    const city = await createCity(app, 'berlin');
    const good = await createCommodity(app, 'gras');
    await setMarket(app, city.id, good.id, 5_000);
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: city.id } });
    const xp = xpForLevel(p, w4.min_level);
    await app.prisma.playerProfession.create({ data: { playerId: u.playerId, field: 'finanzen', xp } });
    await setMoney(app, u.playerId, { cash: w4.min_amount, bank: 100_000_000n });
    await startTick(app, 100);
    // A foundation (W4) credit makes the player a "Papers" candidate at every day start in the lookback.
    const washed = await app.inject({
      method: 'POST',
      url: '/api/v1/laundering',
      headers: auth(u.token),
      payload: { tier: 'foundation', amount: w4.min_amount.toString() },
    });
    expect(washed.statusCode, washed.body).toBe(200);

    // Day starts within the lookback, each with a seed that reveals the player (confiscation + heat).
    const days = [1, 2, 3, 4, 5].map((d) => d * day).filter((t) => t - w4.papers_lookback_ticks < 100);
    const seedFor = (t: number) => {
      for (let i = 0; ; i++) {
        const seed = `tick-lock-${i}`;
        if (uniform(seed, t, `papers/${u.playerId}`, 0) < w4.papers_probability_per_day) return seed;
      }
    };
    const trade = (side: 'BUY' | 'SELL') =>
      app.inject({
        method: 'POST',
        url: '/api/v1/trade',
        headers: auth(u.token),
        payload: { cityId: city.id, commodityId: good.id, side, quantity: 1 },
      });

    for (const t of days) {
      const world: WorldRuntime = { ...app.world, seed: seedFor(t) };
      const [ticked, ...trades] = await Promise.all([
        processTick(app.prisma, p, world, t),
        trade('BUY'),
        trade('BUY'),
        trade('SELL'),
      ]);
      expect(ticked).toBe(true);
      // No 500 (40P01); a SELL may find nothing to sell yet, a business error is fine.
      for (const r of trades) expect(r.statusCode, r.body).toBeLessThan(500);
    }
    const revealed = await app.prisma.gameEvent.count({ where: { type: 'PAPERS', occurred: true } });
    expect(revealed).toBe(days.length);
    const heat = await app.prisma.playerCityHeat.findUnique({
      where: { playerId_cityId: { playerId: u.playerId, cityId: city.id } },
    });
    expect(heat?.heatTick).toBe(days.at(-1));
    // Money projection = Σ journal after all of it.
    const money = await app.prisma.moneyTransaction.groupBy({
      by: ['account'],
      where: { playerId: u.playerId },
      _sum: { amount: true },
    });
    const player = await app.prisma.player.findUniqueOrThrow({ where: { id: u.playerId } });
    const sum = (a: 'CASH' | 'BANK') => money.find((m) => m.account === a)?._sum.amount ?? 0n;
    expect([sum('CASH'), sum('BANK')]).toEqual([player.cash, player.bank]);
  });
});
