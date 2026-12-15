/**
 * Heat decay in the running game (F-CTY-01 with π_eff from F-CTY-04, T-133, TD-032): reads decay lazily
 * from heatTick, writers decay before they add, decay over an event day uses π_eff per day, and the
 * migration backfills heatTick from WorldTick.startedAt. Event, cities and goods come from
 * parameters.toml; expected values from the domain functions (golden-tested in domain/travel and
 * domain/calendar).
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  addDays,
  calendarEffects,
  controlProbability,
  daysBetween,
  heatAt,
  heatDecay,
  occurrenceInYear,
  policeEff,
  tickDate,
  tradeHeat,
  berlinDate,
  type CalendarDate,
} from '../src/domain/index.js';
import { exactFloat } from '../src/lib/float.js';
import { addHeat } from '../src/modules/player/heat.js';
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

const get = (url: string, token: string) =>
  app.inject({ method: 'GET', url: `/api/v1${url}`, headers: auth(token) });

/** A fixed calendar event that does not span the turn of the year, with a good that carries heat. */
function anEvent() {
  const p = app.gameParams;
  const [key, ev] = Object.entries(p.calendar_events ?? {}).find(
    ([, e]) => e.anchor === 'fixed' && e.from < e.to,
  )!;
  const good = Object.keys(p.goods).find((g) => p.goods[g]!.heat > 0)!;
  // Any road connection of the event city.
  const to = Object.keys(p.distances)
    .map((k) => k.split('-') as [string, string])
    .find(([a, b]) => a === ev.city || b === ev.city)!
    .find((c) => c !== ev.city)!;
  return { key, ev, good, to };
}

/** The year after the world's start, so every occurrence lies after the epoch. */
const year = () => berlinDate(app.world.clock.epochMs).year + 1;

/** The first tick whose start lies on `d` (Europe/Berlin). */
function firstTickOn(d: CalendarDate): number {
  const { clock } = app.world;
  const guess = Date.UTC(d.year, d.month - 1, d.day) - 3 * 3_600_000 - clock.epochMs;
  let t = Math.max(1, Math.floor(guess / clock.tickLengthMs));
  while (daysBetween(tickDate(clock, t), d) > 0) t++;
  return t;
}

/** π_eff of a city on the date of `tick`. */
const policeOn = (cid: string, tick: number) =>
  policeEff(app.gameParams, cid, calendarEffects(app.gameParams, tickDate(app.world.clock, tick)));

async function storedHeat(playerId: string, cityId: string) {
  const [row] = await app.prisma.$queryRaw<{ heat: number; heatTick: number }[]>`
    SELECT "heat", "heatTick" FROM "PlayerCityHeat" WHERE "playerId" = ${playerId} AND "cityId" = ${cityId}`;
  return row;
}

async function setHeat(playerId: string, cityId: string, heat: number, heatTick: number) {
  await app.prisma.$executeRaw`
    INSERT INTO "PlayerCityHeat" ("playerId", "cityId", "heat", "heatTick", "updatedAt")
    VALUES (${playerId}, ${cityId}, ${exactFloat(heat)}, ${heatTick}, now())`;
}

async function profileHeat(token: string): Promise<number> {
  const res = await get('/players/me', token);
  expect(res.statusCode).toBe(200);
  return res.json().player.heat;
}

describe('lazy heat decay (F-CTY-01, T-133)', () => {
  it('the profile shows decayed heat; reading writes nothing; a trade decays before it adds', async () => {
    const p = app.gameParams;
    const { key, ev, good } = anEvent();
    const day = addDays(occurrenceInYear(key, ev, year()).to, 1);
    const t0 = firstTickOn(day);
    const n = p.meta.ticks_per_day / 2;
    // Both reads lie on a day without event: constant π, F-CTY-01 as in verify.py.
    expect(policeOn(ev.city, t0 + 1)).toBe(p.city[ev.city]!.police);
    expect(policeOn(ev.city, t0 + n)).toBe(p.city[ev.city]!.police);

    await startTick(app, t0);
    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    const commodity = await createCommodity(app, good);
    await setMarket(app, city.id, commodity.id, 500);
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: city.id } });
    await setMoney(app, u.playerId, { cash: 0n, bank: 100_000_000n });
    const buy = async (quantity: number) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/trade',
        headers: auth(u.token),
        payload: { cityId: city.id, commodityId: commodity.id, side: 'BUY', quantity },
      });
      expect(res.statusCode).toBe(200);
      return res.json();
    };

    const first = await buy(10);
    const H0 = tradeHeat(p, 0, BigInt(first.transaction.total), good);
    expect(first.player.heat).toBe(H0);
    expect(await storedHeat(u.playerId, city.id)).toEqual({ heat: H0, heatTick: t0 });

    await startTick(app, t0 + n);
    const decayed = heatDecay(p, H0, ev.city, n);
    expect(decayed).toBeLessThan(H0);
    expect(await profileHeat(u.token)).toBe(decayed);
    expect(await storedHeat(u.playerId, city.id)).toEqual({ heat: H0, heatTick: t0 });

    const second = await buy(10);
    const H1 = tradeHeat(p, decayed, BigInt(second.transaction.total), good);
    expect(second.player.heat).toBe(H1);
    expect(await storedHeat(u.playerId, city.id)).toEqual({ heat: H1, heatTick: t0 + n });
    // Without decay the stored value would be larger.
    expect(H1).toBeLessThan(tradeHeat(p, H0, BigInt(second.transaction.total), good));
  });

  it('decay over the start of an event day uses π_eff from that day on (F-CTY-04), also in /travel/quote', async () => {
    const p = app.gameParams;
    const { key, ev, to } = anEvent();
    const start = firstTickOn(occurrenceInYear(key, ev, year()).from);
    const piEff = policeOn(ev.city, start);
    const pi = p.city[ev.city]!.police;
    expect(policeOn(ev.city, start - 1)).toBe(pi);
    expect(piEff).toBeGreaterThan(pi);
    const [t0, t1] = [start - 6, start + 10];
    const H = 50;

    await startTick(app, t1);
    const u = await createUser(app);
    const from = await createCity(app, ev.city);
    await createCity(app, to);
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: from.id } });
    await setHeat(u.playerId, from.id, H, t0);

    // Ticks t0+1 … start−1 with π, start … t1 with π_eff, multiplied in this order.
    const expected = heatDecay(
      p,
      heatDecay(p, H, ev.city, start - 1 - t0, pi),
      ev.city,
      t1 - start + 1,
      piEff,
    );
    expect(heatAt(p, app.world.clock, ev.city, H, t0, t1)).toBe(expected);
    expect(expected).not.toBe(heatDecay(p, H, ev.city, t1 - t0));
    expect(await profileHeat(u.token)).toBe(expected);

    const effects = calendarEffects(p, tickDate(app.world.clock, t1));
    const control = controlProbability(p, ev.city, to, {}, expected, 0, 0, (c) => policeEff(p, c, effects));
    const quote = await get(`/travel/quote?to=${to}`, u.token);
    expect(quote.statusCode).toBe(200);
    expect(quote.json().options[0].control).toEqual({
      segments: control.n,
      perSegment: control.pSeg,
      trip: control.pTotal,
    });
  });

  it('a write at a context tick before heatTick (lazy travel resolution) does not decay backwards', async () => {
    const p = app.gameParams;
    const { ev } = anEvent();
    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    await setHeat(u.playerId, city.id, 30, 200);
    const delta = p.travel.heat_on_bust;

    const heat = await app.prisma.$transaction((tx) =>
      addHeat(tx, p, app.world.clock, 190, u.playerId, city.id, delta),
    );
    expect(heat).toBe(Math.min(p.heat.max, 30 + delta));
    expect(await storedHeat(u.playerId, city.id)).toEqual({ heat, heatTick: 200 });
  });

  it('concurrent first writes for a new row both count (row lock instead of overwrite)', async () => {
    const p = app.gameParams;
    const { ev } = anEvent();
    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    const add = (delta: number) =>
      app.prisma.$transaction(async (tx) => {
        const heat = await addHeat(tx, p, app.world.clock, 0, u.playerId, city.id, delta);
        // Hold the transaction open a little, so that the other one runs into the lock.
        await tx.$executeRaw`SELECT pg_sleep(0.05)`;
        return heat;
      });

    const results = await Promise.all([add(3), add(4)]);
    // Whichever runs second sees the first one's heat.
    expect(Math.max(...results)).toBe(7);
    expect([3, 4]).toContain(Math.min(...results));
    expect(await storedHeat(u.playerId, city.id)).toEqual({ heat: 7, heatTick: 0 });
  });

  it('locks the player first: no heat for a deleted player', async () => {
    const p = app.gameParams;
    const { ev } = anEvent();
    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    await app.prisma.player.update({
      where: { id: u.playerId },
      data: { status: 'DELETED', userId: null, deletedAt: new Date() },
    });

    await expect(
      app.prisma.$transaction((tx) => addHeat(tx, p, app.world.clock, 0, u.playerId, city.id, 1)),
    ).rejects.toMatchObject({ statusCode: 404, code: 'PLAYER_NOT_FOUND' });
    expect(await storedHeat(u.playerId, city.id)).toBeUndefined();
  });

  it('caps at heat.max after the decay', async () => {
    const p = app.gameParams;
    const { ev } = anEvent();
    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    await setHeat(u.playerId, city.id, p.heat.max, 1000);

    const heat = await app.prisma.$transaction((tx) =>
      addHeat(tx, p, app.world.clock, 1001, u.playerId, city.id, p.heat.max),
    );
    expect(heat).toBe(p.heat.max);
    expect(await storedHeat(u.playerId, city.id)).toEqual({ heat: p.heat.max, heatTick: 1001 });
  });
});

describe('migration 20261215120000_heat_tick (backfill)', () => {
  it('sets heatTick to the newest tick started before the last write, else 0', async () => {
    const sql = readFileSync(
      new URL('../prisma/migrations/20261215120000_heat_tick/migration.sql', import.meta.url),
      'utf8',
    );
    const backfill = /UPDATE "PlayerCityHeat"[\s\S]*?;/.exec(sql)![0];
    const { ev, to } = anEvent();
    const u = await createUser(app);
    const a = await createCity(app, ev.city);
    const b = await createCity(app, to);
    const base = Date.UTC(2026, 5, 1, 12);
    const at = (minutes: number) => new Date(base + minutes * 60_000);
    for (const [tick, minutes] of [
      [5, 0],
      [6, 10],
      [7, 20],
    ] as const) {
      await app.prisma.worldTick.create({
        data: { tick, parameterSetHash: app.world.parameterSetHash, startedAt: at(minutes) },
      });
    }
    await app.prisma.$executeRaw`
      INSERT INTO "PlayerCityHeat" ("playerId", "cityId", "heat", "heatTick", "updatedAt")
      VALUES (${u.playerId}, ${a.id}, 10, 999, ${at(15)}), (${u.playerId}, ${b.id}, 10, 999, ${at(-5)})`;

    await app.prisma.$executeRawUnsafe(backfill);

    expect(await storedHeat(u.playerId, a.id)).toEqual({ heat: 10, heatTick: 6 });
    expect(await storedHeat(u.playerId, b.id)).toEqual({ heat: 10, heatTick: 0 });
  });
});
