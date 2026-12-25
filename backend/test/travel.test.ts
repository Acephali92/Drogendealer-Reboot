import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  bribeEntity,
  bust,
  calendarEffects,
  controlProbability,
  controlTick as controlTickOf,
  distanceKm,
  firstControlSegment,
  policeEff,
  spoiledQuantity,
  tickDate,
  tickStartMs,
  tripCost,
  uniform,
  xpGain,
} from '../src/domain/index.js';
import { exactFloat } from '../src/lib/float.js';
import { depart } from '../src/modules/travel/travel.service.js';
import { currentTick, processTick } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import {
  addLot,
  auth,
  createCity,
  createCommodity,
  createVehicleType,
  createUser,
  setMoney,
  startTick,
  TEST_PASSWORD,
} from './fixtures.js';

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

const api = (method: 'GET' | 'POST' | 'DELETE', url: string, token: string, payload?: unknown) =>
  app.inject({
    method,
    url: `/api/v1${url}`,
    headers: auth(token),
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });

const FROM = 'berlin';
const TO = 'hamburg';

/** A player in berlin with `kokain` units and optionally a small car. */
async function setup(opts: { kokain?: number; vehicle?: boolean; heat?: number } = {}) {
  const u = await createUser(app);
  const from = await createCity(app, FROM);
  const to = await createCity(app, TO);
  const kokain = await createCommodity(app, 'kokain');
  await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: from.id } });
  if (opts.kokain) await addLot(app, u.playerId, kokain.id, opts.kokain, 1_000n);
  if (opts.vehicle) {
    const type = await createVehicleType(app, 'kleinwagen');
    await app.prisma.vehicle.create({
      data: { playerId: u.playerId, vehicleTypeId: type.id, isActive: true },
    });
  }
  if (opts.heat) {
    await app.prisma.$executeRaw`
      INSERT INTO "PlayerCityHeat" ("playerId", "cityId", "heat", "heatTick", "updatedAt")
      VALUES (${u.playerId}, ${from.id}, ${exactFloat(opts.heat)},
        COALESCE((SELECT MAX("tick") FROM "WorldTick"), 0), now())`;
  }
  return { u, from, to, kokain };
}

/** Advances the world to `tick`: processed by the tick job, or only started (lazy resolution). */
async function advanceTo(tick: number, how: 'job' | 'lazy') {
  for (let t = (await currentTick(app.prisma)) + 1; t <= tick; t++) {
    if (how === 'job') await processTick(app.prisma, app.gameParams, app.world, t);
    else await startTick(app, t);
  }
}

async function travelRow(id: string) {
  return app.prisma.travel.findUniqueOrThrow({ where: { id } });
}

async function playerOf(id: string) {
  return app.prisma.player.findUniqueOrThrow({ where: { id } });
}

async function heatOf(playerId: string, cityId: string): Promise<number> {
  const [row] = await app.prisma.$queryRaw<{ heat: number }[]>`
    SELECT "heat" FROM "PlayerCityHeat" WHERE "playerId" = ${playerId} AND "cityId" = ${cityId}`;
  return row?.heat ?? 0;
}

/** The travel notifications of a player (T-303), oldest first. */
async function notices(playerId: string) {
  return app.prisma.notification.findMany({
    where: { playerId, type: { in: ['TRAVEL_CONTROL', 'TRAVEL_ARRIVED'] } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, type: true, data: true, readAt: true },
  });
}

async function expectJournalsConsistent(playerId: string) {
  const p = await playerOf(playerId);
  const money = await app.prisma.moneyTransaction.groupBy({
    by: ['account'],
    where: { playerId },
    _sum: { amount: true },
  });
  const sum = (a: 'CASH' | 'BANK') => money.find((m) => m.account === a)?._sum.amount ?? 0n;
  expect([sum('CASH'), sum('BANK')]).toEqual([p.cash, p.bank]);
  const moves = await app.prisma.inventoryMovement.aggregate({ where: { playerId }, _sum: { delta: true } });
  const lots = await app.prisma.inventoryLot.aggregate({ where: { playerId }, _sum: { quantity: true } });
  expect(moves._sum.delta ?? 0).toBe(lots._sum.quantity ?? 0);
}

/** π_eff per city on the date of `tick` (F-CTY-04): calendar events raise police presence. */
function policeAt(tick: number) {
  const effects = calendarEffects(app.gameParams, tickDate(app.world.clock, tick));
  return (cid: string) => policeEff(app.gameParams, cid, effects);
}

/**
 * Terms of the trip berlin → hamburg as the rules define them, departing in the current tick. The dev
 * world starts on 2026-01-01, a calendar event day in berlin (F-CTY-04), so π_eff applies.
 */
async function terms(mode: 'TRAIN' | 'VEHICLE', cargo: Record<string, number>, heat = 0, lSchmuggel = 0) {
  const p = app.gameParams;
  const tick = await currentTick(app.prisma);
  const d = distanceKm(p, FROM, TO)!;
  const vehicle = mode === 'VEHICLE' ? 'kleinwagen' : null;
  const hide = vehicle ? p.vehicles.kleinwagen!.hide : 0;
  return {
    d,
    ...tripCost(p, d, vehicle, FROM),
    control: controlProbability(p, FROM, TO, cargo, heat, hide, lSchmuggel, policeAt(tick)),
  };
}

/**
 * Departs with a trip id chosen so that the control plan (seeded, F-TRV-04) is as wanted: no control,
 * or a control on a given segment, optionally with a bribe draw below/above the bribe chance.
 */
async function departPlanned(
  playerId: string,
  mode: 'TRAIN' | 'VEHICLE',
  cargo: Record<string, number>,
  want: { segment: number | null; bribe?: 'success' | 'failure'; cash?: bigint },
) {
  const p = app.gameParams;
  const tick = await currentTick(app.prisma);
  const t = await terms(mode, cargo);
  const chance = bust(p, cargo, t.control.policeAvg, 0, want.cash ?? 0n).bribeChance;
  for (let i = 0; i < 100_000; i++) {
    const id = `trip-${i}`;
    const plan = firstControlSegment(app.world.seed, tick, id, t.control.n, t.control.pSeg);
    if ((plan?.segment ?? null) !== want.segment) continue;
    if (want.bribe && plan) {
      const tK = controlTickOf(tick, t.ticks, plan.segment, t.control.n);
      const u = uniform(app.world.seed, tK, bribeEntity(id), plan.segment);
      if (u < chance !== (want.bribe === 'success')) continue;
    }
    await app.prisma.$transaction((tx) => depart(tx, p, app.world, playerId, { toSlug: TO, mode, id }));
    return { id, tick, ...t };
  }
  throw new Error('no trip id with the wanted plan found');
}

describe('GET /travel/quote', () => {
  it('returns time, cost, cargo space and control risk by train and by vehicle (F-TRV-01…05)', async () => {
    const p = app.gameParams;
    const { u } = await setup({ kokain: 40, vehicle: true });
    const res = await api('GET', `/travel/quote?to=${TO}`, u.token);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const train = await terms('TRAIN', { kokain: 40 });
    const car = await terms('VEHICLE', { kokain: 40 });
    expect(body).toMatchObject({ from: { slug: FROM }, to: { slug: TO }, distanceKm: train.d });
    expect(body.options).toEqual([
      {
        mode: 'TRAIN',
        vehicle: null,
        ticks: train.ticks,
        durationSeconds: train.ticks * p.meta.tick_minutes * 60,
        cost: train.cost.toString(),
        affordable: true,
        capacity: p.player.backpack_capacity,
        used: 40,
        fits: true,
        control: { segments: train.control.n, perSegment: train.control.pSeg, trip: train.control.pTotal },
      },
      {
        mode: 'VEHICLE',
        vehicle: 'kleinwagen',
        ticks: car.ticks,
        durationSeconds: car.ticks * p.meta.tick_minutes * 60,
        cost: car.cost.toString(),
        affordable: true,
        capacity: p.player.backpack_capacity + p.vehicles.kleinwagen!.capacity,
        used: 40,
        fits: true,
        control: { segments: car.control.n, perSegment: car.control.pSeg, trip: car.control.pTotal },
      },
    ]);
  });

  it('offers only the train without a vehicle and refuses unknown or unreachable places', async () => {
    const { u } = await setup();
    const body = (await api('GET', `/travel/quote?to=${TO}`, u.token)).json();
    expect(body.options.map((o: { mode: string }) => o.mode)).toEqual(['TRAIN']);
    expect((await api('GET', '/travel/quote?to=atlantis', u.token)).json().error.code).toBe('CITY_NOT_FOUND');
    await createCity(app, 'mars');
    expect((await api('GET', '/travel/quote?to=mars', u.token)).json().error.code).toBe('NO_ROUTE');
    expect((await api('GET', `/travel/quote?to=${FROM}`, u.token)).json().error.code).toBe('NO_ROUTE');
  });
});

describe('POST /travel', () => {
  it('departs by train: pays the ticket black money first, then bank, and goes on the road', async () => {
    const { u, from, to } = await setup();
    const t = await terms('TRAIN', {});
    const cash = t.cost / 3n;
    await setMoney(app, u.playerId, { cash, bank: t.cost });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/travel',
      headers: { ...auth(u.token), 'idempotency-key': 'go-1' },
      payload: { toCitySlug: TO, mode: 'TRAIN' },
    });
    expect(res.statusCode).toBe(201);
    const { travel } = res.json();
    const tick = await currentTick(app.prisma);
    expect(travel).toMatchObject({
      status: 'IN_PROGRESS',
      mode: 'TRAIN',
      distanceKm: t.d,
      cost: t.cost.toString(),
      departTick: tick,
      arriveTick: tick + t.ticks,
      arrivesAt: new Date(tickStartMs(app.world.clock, tick + t.ticks)).toISOString(),
      waitingForControl: false,
      fromCity: { slug: FROM },
      toCity: { slug: TO },
      vehicle: null,
      control: null,
    });
    const player = await playerOf(u.playerId);
    expect(player).toMatchObject({
      status: 'TRAVELING',
      currentCityId: null,
      cash: 0n,
      bank: t.cost - (t.cost - cash),
    });
    const money = await app.prisma.moneyTransaction.findMany({
      where: { playerId: u.playerId, reason: 'TRAVEL_TICKET' },
      orderBy: { seq: 'asc' },
    });
    expect(money.map((m) => [m.account, m.amount, m.refId])).toEqual([
      ['CASH', -cash, travel.id],
      ['BANK', -(t.cost - cash), travel.id],
    ]);
    expect(await travelRow(travel.id)).toMatchObject({
      fromCityId: from.id,
      toCityId: to.id,
      controlTick: null,
    });

    // The same key replays; a new departure while on the road is refused, trading as well.
    const again = await app.inject({
      method: 'POST',
      url: '/api/v1/travel',
      headers: { ...auth(u.token), 'idempotency-key': 'go-1' },
      payload: { toCitySlug: TO, mode: 'TRAIN' },
    });
    expect(again.json()).toEqual(res.json());
    expect((await api('POST', '/travel', u.token, { toCitySlug: TO, mode: 'TRAIN' })).json().error.code).toBe(
      'PLAYER_BUSY',
    );
    expect(await app.prisma.travel.count()).toBe(1);
    await expectJournalsConsistent(u.playerId);
  });

  it('departs by vehicle and books fuel', async () => {
    const { u } = await setup({ vehicle: true });
    const t = await terms('VEHICLE', {});
    const res = await api('POST', '/travel', u.token, { toCitySlug: TO, mode: 'VEHICLE' });
    expect(res.statusCode).toBe(201);
    expect(res.json().travel).toMatchObject({
      mode: 'VEHICLE',
      cost: t.cost.toString(),
      vehicle: { vehicleType: { slug: 'kleinwagen' } },
    });
    const fuel = await app.prisma.moneyTransaction.findMany({ where: { reason: 'TRAVEL_FUEL' } });
    expect(fuel.reduce((s, m) => s - m.amount, 0n)).toBe(t.cost);
  });

  it('refuses without vehicle, with too much cargo, without money or outside a city – without effect', async () => {
    const p = app.gameParams;
    const { u } = await setup({ kokain: p.player.backpack_capacity + 1 });
    const go = (mode: string) => api('POST', '/travel', u.token, { toCitySlug: TO, mode });
    expect((await go('VEHICLE')).json().error.code).toBe('NO_ACTIVE_VEHICLE');
    const tooMuch = await go('TRAIN');
    expect(tooMuch.statusCode).toBe(422);
    expect(tooMuch.json().error).toMatchObject({
      code: 'CARGO_TOO_LARGE',
      details: { capacity: p.player.backpack_capacity, used: p.player.backpack_capacity + 1 },
    });

    const poor = await setup();
    await setMoney(app, poor.u.playerId, { cash: 1n, bank: 0n });
    expect(
      (await api('POST', '/travel', poor.u.token, { toCitySlug: TO, mode: 'TRAIN' })).json().error.code,
    ).toBe('INSUFFICIENT_FUNDS');
    await app.prisma.player.update({ where: { id: poor.u.playerId }, data: { currentCityId: null } });
    expect(
      (await api('POST', '/travel', poor.u.token, { toCitySlug: TO, mode: 'TRAIN' })).json().error.code,
    ).toBe('NOT_IN_CITY');
    for (const bad of [
      { toCitySlug: TO, mode: 'PLANE' },
      { toCitySlug: TO },
      { toCitySlug: TO, mode: 'TRAIN', x: 1 },
    ])
      expect((await api('POST', '/travel', u.token, bad)).statusCode).toBe(400);
    expect(await app.prisma.travel.count()).toBe(0);
    expect(
      await app.prisma.moneyTransaction.count({
        where: { reason: { in: ['TRAVEL_FUEL', 'TRAVEL_TICKET'] } },
      }),
    ).toBe(0);
  });
});

describe('arrival (tick job and lazy resolution)', () => {
  for (const how of ['job', 'lazy'] as const) {
    it(`arrives at the planned tick without a control and gains Schmuggel XP (${how})`, async () => {
      const p = app.gameParams;
      const { u, to } = await setup({ kokain: 50 });
      const trip = await departPlanned(u.playerId, 'TRAIN', { kokain: 50 }, { segment: null });
      const arriveTick = trip.tick + trip.ticks;

      await advanceTo(arriveTick - 1, how);
      expect((await api('GET', '/travel/current', u.token)).json().travel).toMatchObject({
        status: 'IN_PROGRESS',
      });
      expect((await playerOf(u.playerId)).status).toBe('TRAVELING');

      await advanceTo(arriveTick, how);
      expect((await api('GET', '/travel/current', u.token)).json()).toEqual({ travel: null });
      expect(await playerOf(u.playerId)).toMatchObject({ status: 'IDLE', currentCityId: to.id });
      expect(await travelRow(trip.id)).toMatchObject({ status: 'ARRIVED', arrivedTick: arriveTick });
      const xp = xpGain(p, { field: 'schmuggel', km: trip.d, hv: trip.control.hv });
      const prof = await app.prisma.playerProfession.findUnique({
        where: { playerId_field: { playerId: u.playerId, field: 'schmuggel' } },
      });
      expect(prof?.xp).toBe(xp);
      expect(xp).toBeGreaterThan(0);
      // The goods are still there.
      expect(await app.prisma.inventoryLot.aggregate({ _sum: { quantity: true } })).toMatchObject({
        _sum: { quantity: 50 },
      });
      // One arrival notice without a control result (T-303).
      expect(await notices(u.playerId)).toEqual([
        {
          id: `travel-arrival-${trip.id}`,
          type: 'TRAVEL_ARRIVED',
          readAt: null,
          data: {
            link: '/reisen',
            travelId: trip.id,
            toCitySlug: TO,
            arrivedTick: arriveTick,
            outcome: null,
            bribePaid: '0',
            confiscated: null,
          },
        },
      ]);
    });
  }

  it('gives no Schmuggel XP without cargo and plans no control without cargo (F-TRV-05)', async () => {
    const { u } = await setup();
    await api('POST', '/travel', u.token, { toCitySlug: TO, mode: 'TRAIN' });
    const trip = await app.prisma.travel.findFirstOrThrow();
    expect(trip.controlTick).toBeNull();
    await advanceTo(trip.arriveTick, 'job');
    expect((await travelRow(trip.id)).status).toBe('ARRIVED');
    expect(await app.prisma.playerProfession.count()).toBe(0);
  });
});

describe('police control (F-TRV-04/06)', () => {
  it('opens the control at its tick, shows the offer and times out to cooperating (tick job)', async () => {
    const p = app.gameParams;
    const cargo = { kokain: 200 };
    const { u, to } = await setup({ kokain: 200, vehicle: true });
    await setMoney(app, u.playerId, { cash: 500_000n, bank: 100_000n });
    const trip = await departPlanned(u.playerId, 'VEHICLE', cargo, { segment: 1 });
    const tK = controlTickOf(trip.tick, trip.ticks, 1, trip.control.n);
    const deadline = tK + p.travel.control_decision_timeout_ticks;

    await advanceTo(tK - 1, 'job');
    expect((await api('GET', '/travel/current', u.token)).json().travel.control).toBeNull(); // still secret
    expect(await notices(u.playerId)).toEqual([]);
    await advanceTo(tK, 'job');
    const controlNotice = {
      id: `travel-control-${trip.id}`,
      type: 'TRAVEL_CONTROL',
      readAt: null,
      data: {
        link: '/reisen',
        travelId: trip.id,
        toCitySlug: TO,
        controlTick: tK,
        decideUntilTick: deadline,
      },
    };
    expect(await notices(u.playerId)).toEqual([controlNotice]);
    const cashNow = (await playerOf(u.playerId)).cash;
    const b = bust(p, cargo, trip.control.policeAvg, 0, cashNow);
    const open = (await api('GET', '/travel/current', u.token)).json().travel;
    expect(open).toMatchObject({
      waitingForControl: true,
      control: {
        tick: tK,
        decideUntilTick: deadline,
        outcome: null,
        cargoBaseValue: b.cargoBaseValue.toString(),
        carriedCash: cashNow.toString(),
        bribeCost: b.bribeCost.toString(),
        bribeChance: b.bribeChance,
        bribePossible: b.bribePossible,
      },
    });

    await advanceTo(deadline - 1, 'job');
    expect((await travelRow(trip.id)).controlOutcome).toBeNull();
    expect(await notices(u.playerId)).toEqual([controlNotice]); // once, not every tick
    await advanceTo(deadline, 'job');
    const row = await travelRow(trip.id);
    expect(row).toMatchObject({ controlOutcome: 'TIMED_OUT', controlResolvedTick: deadline });
    const player = await playerOf(u.playerId);
    expect(player.cash).toBe(0n);
    expect(player.bank).toBe(100_000n);
    expect(await app.prisma.inventoryLot.count()).toBe(0);
    expect(await heatOf(u.playerId, to.id)).toBe(p.travel.heat_on_bust);
    const event = await app.prisma.gameEvent.findUniqueOrThrow({ where: { id: row.controlEventId! } });
    expect(event).toMatchObject({
      type: 'POLICE_CONTROL',
      occurred: true,
      tick: deadline,
      actorType: 'SYSTEM',
    });
    expect(event.detail).toMatchObject({
      travelId: trip.id,
      segment: 1,
      timedOut: true,
      decision: 'COOPERATE',
    });

    // Arrival at the planned tick (the control was decided before), without XP after a confiscation.
    await advanceTo(Math.max(trip.tick + trip.ticks, deadline), 'job');
    expect(await travelRow(trip.id)).toMatchObject({ status: 'ARRIVED' });
    expect(await app.prisma.playerProfession.count()).toBe(0);
    // The arrival notice carries the result, read from the journals (refId = control event).
    const [, arrived] = await notices(u.playerId);
    expect(arrived).toMatchObject({
      type: 'TRAVEL_ARRIVED',
      data: {
        outcome: 'TIMED_OUT',
        bribePaid: '0',
        confiscated: { cash: cashNow.toString(), goods: { kokain: 200 } },
      },
    });
    await expectJournalsConsistent(u.playerId);
  });

  for (const result of ['success', 'failure'] as const) {
    it(`resolves a bribe (${result}) with U(seed, t_K, bribe/<trip>, j)`, async () => {
      const p = app.gameParams;
      const cargo = { kokain: 200 };
      const { u, to } = await setup({ kokain: 200, vehicle: true });
      const t = await terms('VEHICLE', cargo);
      const cost = bust(p, cargo, t.control.policeAvg, 0, 0n).bribeCost;
      const cash = cost + cost / 2n + t.cost; // enough for fuel and one bribe
      await setMoney(app, u.playerId, { cash, bank: 0n });
      const trip = await departPlanned(u.playerId, 'VEHICLE', cargo, { segment: 1, bribe: result, cash });
      const tK = controlTickOf(trip.tick, trip.ticks, 1, trip.control.n);
      await advanceTo(tK, 'lazy');
      // Lazy: the next request of the player creates the notice before the route reads it.
      const bell = (await api('GET', '/notifications', u.token)).json();
      expect(bell.items.map((n: { type: string }) => n.type)).toEqual(['TRAVEL_CONTROL']);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/travel/control',
        headers: { ...auth(u.token), 'idempotency-key': 'decide' },
        payload: { decision: 'BRIBE' },
      });
      expect(res.statusCode).toBe(200);
      const carried = cash - t.cost;
      if (result === 'success') {
        expect(res.json().control).toMatchObject({
          outcome: 'BRIBED',
          bribePaid: cost.toString(),
          confiscated: null,
        });
        expect((await playerOf(u.playerId)).cash).toBe(carried - cost);
        expect(await app.prisma.inventoryLot.aggregate({ _sum: { quantity: true } })).toMatchObject({
          _sum: { quantity: 200 },
        });
        expect(await heatOf(u.playerId, to.id)).toBe(0);
      } else {
        expect(res.json().control).toMatchObject({
          outcome: 'BRIBE_FAILED',
          bribePaid: cost.toString(),
          confiscated: { cash: (carried - cost).toString(), goods: { kokain: 200 } },
        });
        expect((await playerOf(u.playerId)).cash).toBe(0n);
        expect(await heatOf(u.playerId, to.id)).toBe(p.travel.heat_on_bust);
      }
      expect(res.json().travel.control.outcome).toBe(result === 'success' ? 'BRIBED' : 'BRIBE_FAILED');
      const replay = await app.inject({
        method: 'POST',
        url: '/api/v1/travel/control',
        headers: { ...auth(u.token), 'idempotency-key': 'decide' },
        payload: { decision: 'BRIBE' },
      });
      expect(replay.json()).toEqual(res.json());
      expect(
        (await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' })).json().error.code,
      ).toBe('NO_OPEN_CONTROL');
      const event = await app.prisma.gameEvent.findFirstOrThrow({ where: { type: 'POLICE_CONTROL' } });
      expect(event).toMatchObject({ actorType: 'PLAYER', actorPlayerId: u.playerId, tick: tK });

      // XP on arrival only after a successful bribe.
      await advanceTo(trip.tick + trip.ticks, 'lazy');
      await api('GET', '/players/me', u.token);
      expect((await travelRow(trip.id)).status).toBe('ARRIVED');
      expect(await app.prisma.playerProfession.count()).toBe(result === 'success' ? 1 : 0);
      expect((await notices(u.playerId)).map((n) => [n.type, n.data])).toEqual([
        ['TRAVEL_CONTROL', expect.objectContaining({ controlTick: tK })],
        [
          'TRAVEL_ARRIVED',
          expect.objectContaining({
            outcome: result === 'success' ? 'BRIBED' : 'BRIBE_FAILED',
            bribePaid: cost.toString(),
            confiscated:
              result === 'success' ? null : { cash: (carried - cost).toString(), goods: { kokain: 200 } },
          }),
        ],
      ]);
      await expectJournalsConsistent(u.playerId);
    });
  }

  it('cooperating confiscates; a bribe without enough cash and decisions without an open control are refused', async () => {
    const cargo = { kokain: 200 };
    const { u } = await setup({ kokain: 200, vehicle: true });
    expect((await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' })).json().error.code).toBe(
      'NO_OPEN_CONTROL',
    );
    const t = await terms('VEHICLE', cargo);
    await setMoney(app, u.playerId, { cash: t.cost + 10n, bank: 0n });
    const trip = await departPlanned(u.playerId, 'VEHICLE', cargo, { segment: 2 });
    const tK = controlTickOf(trip.tick, trip.ticks, 2, trip.control.n);
    await advanceTo(tK - 1, 'lazy');
    expect((await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' })).json().error.code).toBe(
      'NO_OPEN_CONTROL',
    );
    await advanceTo(tK, 'lazy');
    expect((await api('POST', '/travel/control', u.token, { decision: 'BRIBE' })).json().error.code).toBe(
      'BRIBE_NOT_POSSIBLE',
    );
    const res = await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' });
    expect(res.json().control).toMatchObject({
      outcome: 'COOPERATED',
      confiscated: { cash: '10', goods: { kokain: 200 } },
    });
    expect(await app.prisma.inventoryLot.count()).toBe(0);
    await expectJournalsConsistent(u.playerId);
  });

  it('lets the arrival wait for an open control on the last segment (PO 2026-12-10)', async () => {
    const p = app.gameParams;
    const cargo = { kokain: 200 };
    const { u, to } = await setup({ kokain: 200, vehicle: true });
    const n = (await terms('VEHICLE', cargo)).control.n;
    const trip = await departPlanned(u.playerId, 'VEHICLE', cargo, { segment: n });
    const arriveTick = trip.tick + trip.ticks;
    expect(controlTickOf(trip.tick, trip.ticks, n, n)).toBe(arriveTick);

    await advanceTo(arriveTick + 1, 'job');
    expect(await travelRow(trip.id)).toMatchObject({ status: 'IN_PROGRESS', controlOutcome: null });
    expect((await api('GET', '/travel/current', u.token)).json().travel).toMatchObject({
      waitingForControl: true,
    });
    const res = await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' });
    expect(res.json().travel).toMatchObject({ status: 'ARRIVED', arriveTick: arriveTick + 1 });
    expect(await playerOf(u.playerId)).toMatchObject({ status: 'IDLE', currentCityId: to.id });
    expect(await travelRow(trip.id)).toMatchObject({
      controlResolvedTick: arriveTick + 1,
      arrivedTick: arriveTick + 1,
    });
    expect(p.travel.control_decision_timeout_ticks).toBeGreaterThan(1);
  });

  for (const how of ['decision', 'timeout'] as const) {
    it(`finds nothing when all cargo spoiled by the control tick; cash stays untouched (${how})`, async () => {
      const p = app.gameParams;
      const { u, from, to } = await setup();
      const pilze = await createCommodity(app, 'pilze');
      // One unit spoils after a single tick: ⌊1 · (1 − r)^dt⌋ = 0 for dt ≥ 1 (F-TRD-04).
      expect(spoiledQuantity(p, 1, 'pilze', 1)).toBe(0);
      await addLot(app, u.playerId, pilze.id, 1, 1_000n);
      const t = await terms('TRAIN', { pilze: 1 });
      await setMoney(app, u.playerId, { cash: t.cost + 5_000n, bank: 0n });
      const trip = await departPlanned(u.playerId, 'TRAIN', { pilze: 1 }, { segment: 1 });
      const tK = controlTickOf(trip.tick, trip.ticks, 1, trip.control.n);
      const deadline = tK + p.travel.control_decision_timeout_ticks;
      const before = await playerOf(u.playerId);
      expect(before.cash).toBe(5_000n);

      if (how === 'decision') {
        await advanceTo(tK, 'lazy');
        const res = await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' });
        expect(res.statusCode).toBe(200);
        expect(res.json().control).toEqual({ outcome: 'NOTHING_FOUND', bribePaid: '0', confiscated: null });
      } else {
        await advanceTo(deadline, 'job');
      }
      const row = await travelRow(trip.id);
      expect(row).toMatchObject({
        controlOutcome: 'NOTHING_FOUND',
        controlResolvedTick: how === 'decision' ? tK : deadline,
      });
      expect(await playerOf(u.playerId)).toMatchObject({ cash: before.cash, bank: before.bank });
      expect(await heatOf(u.playerId, to.id)).toBe(0);
      expect(await heatOf(u.playerId, from.id)).toBe(0);
      const event = await app.prisma.gameEvent.findUniqueOrThrow({ where: { id: row.controlEventId! } });
      expect(event).toMatchObject({ type: 'POLICE_CONTROL', occurred: true });
      expect(event.detail).toMatchObject({ travelId: trip.id, segment: 1, nothingFound: true });

      await advanceTo(Math.max(trip.tick + trip.ticks, row.controlResolvedTick!), 'job');
      expect(await playerOf(u.playerId)).toMatchObject({ status: 'IDLE', currentCityId: to.id });
      await expectJournalsConsistent(u.playerId);
    });
  }

  it('still controls normally when the cargo was there at the control tick and spoils before the decision', async () => {
    const p = app.gameParams;
    const { u } = await setup();
    const pilze = await createCommodity(app, 'pilze');
    // Two units: the last dt with one unit left is `last`; one tick later nothing is left.
    let last = 0;
    while (spoiledQuantity(p, 2, 'pilze', last + 1) >= 1) last++;
    expect(spoiledQuantity(p, 2, 'pilze', last)).toBe(1);
    const t = await terms('TRAIN', { pilze: 1 });
    const segmentTicks = controlTickOf(0, t.ticks, 1, t.control.n); // t_K − t_dep for segment 1
    const departTick = last; // so that the lot can be dated back to tick t_K − last ≥ 0
    await advanceTo(departTick, 'lazy');
    const tK = departTick + segmentTicks;
    await addLot(app, u.playerId, pilze.id, 2, 1_000n, tK - last);
    expect(spoiledQuantity(p, 2, 'pilze', departTick - (tK - last))).toBe(1); // one unit at departure
    await setMoney(app, u.playerId, { cash: t.cost + 5_000n, bank: 0n });
    const trip = await departPlanned(u.playerId, 'TRAIN', { pilze: 1 }, { segment: 1 });
    expect(controlTickOf(trip.tick, trip.ticks, 1, trip.control.n)).toBe(tK);

    await advanceTo(tK + 1, 'lazy'); // the unit is gone now, but it was there at t_K
    const res = await api('POST', '/travel/control', u.token, { decision: 'COOPERATE' });
    expect(res.json().control).toMatchObject({ outcome: 'COOPERATED', confiscated: { cash: '5000' } });
    expect((await playerOf(u.playerId)).cash).toBe(0n);
    await expectJournalsConsistent(u.playerId);
  });

  it('gives the same result with the tick job and with lazy resolution', async () => {
    const cargo = { kokain: 200 };
    const run = async (how: 'job' | 'lazy') => {
      await truncateAll(app);
      const { u } = await setup({ kokain: 200, vehicle: true });
      await setMoney(app, u.playerId, { cash: 300_000n, bank: 50_000n });
      const trip = await departPlanned(u.playerId, 'VEHICLE', cargo, { segment: 1 });
      await advanceTo(trip.tick + trip.ticks + app.gameParams.travel.control_decision_timeout_ticks + 1, how);
      await api('GET', '/players/me', u.token); // lazy resolution; a no-op after the tick job
      const row = await travelRow(trip.id);
      const money = await app.prisma.moneyTransaction.findMany({
        where: { playerId: u.playerId, reason: { in: ['CONFISCATION', 'TRAVEL_FUEL'] } },
        orderBy: { seq: 'asc' },
        select: { reason: true, account: true, amount: true, tick: true },
      });
      const moves = await app.prisma.inventoryMovement.findMany({
        where: { playerId: u.playerId, reason: 'CONFISCATION' },
        select: { delta: true, tick: true },
      });
      return {
        row: {
          status: row.status,
          outcome: row.controlOutcome,
          resolved: row.controlResolvedTick,
          arrived: row.arrivedTick,
        },
        money,
        moves,
        // Only the arrival notice: the control notice exists only if the control was seen while open.
        arrival: (await notices(u.playerId)).find((n) => n.type === 'TRAVEL_ARRIVED')?.data,
      };
    };
    const byJob = await run('job');
    const lazy = await run('lazy');
    expect(byJob.row.outcome).toBe('TIMED_OUT');
    expect(byJob.arrival).toMatchObject({ outcome: 'TIMED_OUT' });
    expect(lazy).toEqual(byJob);
  });
});

describe('account deletion and export during a trip', () => {
  it('hides a control that has not happened yet in the export and cancels the trip on deletion', async () => {
    const cargo = { kokain: 200 };
    const { u } = await setup({ kokain: 200, vehicle: true });
    const trip = await departPlanned(u.playerId, 'VEHICLE', cargo, { segment: 2 });
    const exported = (await api('GET', '/players/me/export', u.token)).json();
    expect(exported.formatVersion).toBe(7);
    expect(exported.player.travels[0]).toMatchObject({
      id: trip.id,
      controlTick: null,
      controlSegment: null,
    });

    const del = await app.inject({
      method: 'DELETE',
      url: '/api/v1/players/me',
      headers: auth(u.token),
      payload: { password: TEST_PASSWORD },
    });
    expect(del.statusCode).toBe(204);
    expect(await travelRow(trip.id)).toMatchObject({ status: 'CANCELLED' });
    // The tick job leaves the cancelled trip alone.
    await advanceTo(trip.tick + trip.ticks + 5, 'job');
    expect(await travelRow(trip.id)).toMatchObject({ status: 'CANCELLED', controlOutcome: null });
  });
});
