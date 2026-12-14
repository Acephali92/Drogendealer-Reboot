/**
 * Calendar events in the running game (F-CTY-04, T-131): demand factor in trade, π_eff in travel
 * controls, ticker message at the start of an event, GET /calendar-events. Event, city and goods come
 * from parameters.toml; expected values from the domain functions (golden-tested in domain/calendar).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  addDays,
  berlinDate,
  buyCost,
  calendarDemand,
  calendarEffects,
  controlProbability,
  daysBetween,
  isoDate,
  occurrenceInYear,
  policeEff,
  tickDate,
  type CalendarDate,
} from '../src/domain/index.js';
import { CALENDAR_EVENT_STARTED, currentTick, processTick } from '../src/modules/world/world-clock.js';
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

const get = (url: string, token?: string) =>
  app.inject({ method: 'GET', url: `/api/v1${url}`, ...(token ? { headers: auth(token) } : {}) });

/** Calendar events of parameters.toml. */
const events = () => app.gameParams.calendar_events ?? {};

/** An event that is not the one at the dev world's start (2026-01-01), with its first demand good. */
function anEvent() {
  const [key, ev] = Object.entries(events()).find(([, e]) => e.anchor === 'fixed' && e.from < e.to)!;
  const good = Object.keys(ev.demand)[0]!;
  return { key, ev, good };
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

/** Every city of parameters.toml as a row (startup creates them; truncateAll removes them). */
async function createAllCities() {
  for (const slug of Object.keys(app.gameParams.city)) await createCity(app, slug);
}

describe('trade during a calendar event (F-CTY-04 in F-ECO-06, F-TRD-01)', () => {
  it('prices contain the demand factor; the trade journal records it', async () => {
    const p = app.gameParams;
    const { key, ev, good } = anEvent();
    const o = occurrenceInYear(key, ev, year());
    const tick = firstTickOn(o.from);
    await startTick(app, tick);
    expect(await currentTick(app.prisma)).toBe(tick);

    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    const commodity = await createCommodity(app, good);
    const S = 500;
    await setMarket(app, city.id, commodity.id, S);
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: city.id } });
    await setMoney(app, u.playerId, { cash: 0n, bank: 100_000_000n });

    const f = calendarDemand(calendarEffects(p, tickDate(app.world.clock, tick)), ev.city, good);
    expect(f).toBe(ev.demand[good]);
    const q = 10;
    const withEvent = buyCost(p, ev.city, good, { S, x: 0, mods: { demand: f, supply: 1 } }, q, 0).cost;
    const without = buyCost(p, ev.city, good, { S, x: 0 }, q, 0).cost;
    expect(withEvent).toBeGreaterThan(without);

    const quote = await get(
      `/cities/${ev.city}/market/quote?commodityId=${commodity.id}&side=BUY&quantity=${q}`,
      u.token,
    );
    expect(quote.statusCode).toBe(200);
    expect(quote.json().total).toBe(withEvent.toString());

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/trade',
      headers: auth(u.token),
      payload: { cityId: city.id, commodityId: commodity.id, side: 'BUY', quantity: q },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().transaction.total).toBe(withEvent.toString());
    const change = await app.prisma.marketStateChange.findFirstOrThrow({ where: { cause: 'TRADE' } });
    expect(change.detail).toMatchObject({ q, calendar_demand: f });
  });

  it('the day after the event the price is back to normal and the journal has no factor', async () => {
    const p = app.gameParams;
    const { key, ev, good } = anEvent();
    const o = occurrenceInYear(key, ev, year());
    await startTick(app, firstTickOn(addDays(o.to, 1)));

    const u = await createUser(app);
    const city = await createCity(app, ev.city);
    const commodity = await createCommodity(app, good);
    await setMarket(app, city.id, commodity.id, 500);
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: city.id } });
    await setMoney(app, u.playerId, { cash: 0n, bank: 100_000_000n });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/trade',
      headers: auth(u.token),
      payload: { cityId: city.id, commodityId: commodity.id, side: 'BUY', quantity: 10 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().transaction.total).toBe(
      buyCost(p, ev.city, good, { S: 500, x: 0 }, 10, 0).cost.toString(),
    );
    const change = await app.prisma.marketStateChange.findFirstOrThrow({ where: { cause: 'TRADE' } });
    expect(change.detail).not.toHaveProperty('calendar_demand');
  });
});

describe('travel controls during a calendar event (F-CTY-04 in F-TRV-04)', () => {
  it('quote and departure use π_eff of the departure tick', async () => {
    const p = app.gameParams;
    const { key, ev } = anEvent();
    const o = occurrenceInYear(key, ev, year());
    const tick = firstTickOn(o.from);
    await startTick(app, tick);
    // Any road connection of the event city.
    const to = Object.keys(p.distances)
      .map((k) => k.split('-') as [string, string])
      .find(([a, b]) => a === ev.city || b === ev.city)!
      .find((c) => c !== ev.city)!;
    const u = await createUser(app);
    const from = await createCity(app, ev.city);
    await createCity(app, to);
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: from.id } });

    const effects = calendarEffects(p, tickDate(app.world.clock, tick));
    expect(policeEff(p, ev.city, effects)).toBeGreaterThan(p.city[ev.city]!.police);
    const expected = controlProbability(p, ev.city, to, {}, 0, 0, 0, (c) => policeEff(p, c, effects));
    const plain = controlProbability(p, ev.city, to, {}, 0, 0, 0);
    expect(expected.pSeg).toBeGreaterThan(plain.pSeg);

    const quote = await get(`/travel/quote?to=${to}`, u.token);
    expect(quote.statusCode).toBe(200);
    expect(quote.json().options[0].control).toEqual({
      segments: expected.n,
      perSegment: expected.pSeg,
      trip: expected.pTotal,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/travel',
      headers: auth(u.token),
      payload: { toCitySlug: to, mode: 'TRAIN' },
    });
    expect(res.statusCode).toBe(201);
    const [row] = await app.prisma.$queryRaw<{ pSeg: number; policeAvg: number }[]>`
      SELECT "pSeg", "policeAvg" FROM "Travel"`;
    expect(row).toEqual({ pSeg: expected.pSeg, policeAvg: expected.policeAvg });
  });
});

describe('ticker message when an event starts', () => {
  it('writes one CALENDAR_EVENT_STARTED message on the first tick of the first day', async () => {
    const p = app.gameParams;
    const { key, ev } = anEvent();
    const o = occurrenceInYear(key, ev, year());
    const tick = firstTickOn(o.from);

    expect(await processTick(app.prisma, p, app.world, tick - 1)).toBe(true);
    expect(await app.prisma.tickerEvent.count({ where: { type: CALENDAR_EVENT_STARTED } })).toBe(0);
    expect(await processTick(app.prisma, p, app.world, tick)).toBe(true);
    expect(await processTick(app.prisma, p, app.world, tick + 1)).toBe(true);
    expect(await processTick(app.prisma, p, app.world, tick)).toBe(false);

    const u = await createUser(app);
    const res = await get('/ticker', u.token);
    expect(res.statusCode).toBe(200);
    const started = res.json().events.filter((e: { type: string }) => e.type === CALENDAR_EVENT_STARTED);
    const from = isoDate(o.from);
    expect(started).toEqual([
      {
        id: `calendar-${key}-${from}`,
        type: CALENDAR_EVENT_STARTED,
        message: `${ev.name} in ${p.city[ev.city]!.name} hat begonnen.`,
        data: { key, city: ev.city, from, to: isoDate(o.to) },
        createdAt: new Date(app.world.clock.epochMs + tick * app.world.clock.tickLengthMs).toISOString(),
      },
    ]);
  });
});

describe('GET /calendar-events', () => {
  it('lists active and upcoming events with concrete dates', async () => {
    const { key, ev } = anEvent();
    const o = occurrenceInYear(key, ev, year());
    const tick = firstTickOn(o.from);
    await startTick(app, tick);
    await createAllCities();
    const u = await createUser(app);

    const res = await get('/calendar-events', u.token);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.today).toBe(isoDate(o.from));
    const city = await app.prisma.city.findUniqueOrThrow({ where: { slug: ev.city } });
    expect(body.events).toContainEqual({
      key,
      name: ev.name,
      city: { id: city.id, slug: ev.city, name: app.gameParams.city[ev.city]!.name },
      from: isoDate(o.from),
      to: isoDate(o.to),
      active: true,
      // Qualitative only (Agent 2): goods with a factor > 1 and whether there is more police, no numbers.
      demandGoods: Object.keys(ev.demand).filter((g) => ev.demand[g]! > 1),
      morePolice: ev.police > 1,
    });
    // Default look-ahead 30 days; active events first, then by start date.
    for (const e of body.events) {
      expect(daysBetween(o.from, parseIso(e.from))).toBeLessThanOrEqual(30);
      expect(daysBetween(o.from, parseIso(e.to))).toBeGreaterThanOrEqual(0);
      expect(e.active).toBe(daysBetween(parseIso(e.from), o.from) >= 0);
    }
    const order = body.events.map((e: { active: boolean; from: string }) => `${e.active ? 0 : 1}/${e.from}`);
    expect(order).toEqual([...order].sort());
    expect(JSON.stringify(body)).not.toMatch(/police":\s*[0-9]|demand":/);

    const short = (await get('/calendar-events?days=1', u.token)).json();
    expect(short.events.length).toBeLessThanOrEqual(body.events.length);
    const year366 = (await get('/calendar-events?days=366', u.token)).json();
    expect(new Set(year366.events.map((e: { key: string }) => e.key)).size).toBe(
      Object.keys(events()).length,
    );
  });

  it('New Year: an event that started last year is active', async () => {
    const [key, ev] = Object.entries(events()).find(([, e]) => e.anchor === 'fixed' && e.to < e.from)!;
    const o = occurrenceInYear(key, ev, year());
    await startTick(app, firstTickOn(o.to));
    await createAllCities();
    const u = await createUser(app);
    const body = (await get('/calendar-events?days=1', u.token)).json();
    expect(body.today).toBe(isoDate(o.to));
    expect(body.events).toContainEqual(
      expect.objectContaining({ key, from: isoDate(o.from), to: isoDate(o.to), active: true }),
    );
  });

  it('filters by city; unknown cities are 404', async () => {
    const { key, ev } = anEvent();
    const o = occurrenceInYear(key, ev, year());
    await startTick(app, firstTickOn(o.from));
    await createAllCities();
    const u = await createUser(app);
    const own = (await get(`/calendar-events?city=${ev.city}&days=366`, u.token)).json();
    expect(own.events.length).toBeGreaterThan(0);
    expect(own.events.every((e: { city: { slug: string } }) => e.city.slug === ev.city)).toBe(true);
    expect(own.events.some((e: { key: string }) => e.key === key)).toBe(true);
    const other = Object.keys(app.gameParams.city).find(
      (c) => !Object.values(events()).some((e) => e.city === c),
    );
    if (other) expect((await get(`/calendar-events?city=${other}`, u.token)).json().events).toEqual([]);
    const missing = await get('/calendar-events?city=atlantis', u.token);
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('CITY_NOT_FOUND');
  });

  it('validates days and requires a login', async () => {
    const u = await createUser(app);
    expect((await get('/calendar-events?days=0', u.token)).statusCode).toBe(400);
    expect((await get('/calendar-events?days=367', u.token)).statusCode).toBe(400);
    expect((await get('/calendar-events')).statusCode).toBe(401);
  });
});

function parseIso(iso: string): CalendarDate {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return { year: y, month: m, day: d };
}
