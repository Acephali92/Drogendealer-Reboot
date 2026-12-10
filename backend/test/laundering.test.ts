import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { gamblingRate, uniform, xpForLevel } from '../src/domain/index.js';
import { exactFloat } from '../src/lib/float.js';
import { recordGameEvent, resolvePoliceControl } from '../src/modules/laundering/control.service.js';
import { repayLoanFromRevenue } from '../src/modules/laundering/loan-shark.service.js';
import { bookMoney } from '../src/modules/money/ledger.js';
import { processTick, type WorldRuntime } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import {
  addLot,
  auth,
  createCity,
  createCommodity,
  createEquipmentType,
  createUser,
  inJournal,
  setMarket,
  startTick,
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

const api = (
  method: 'GET' | 'POST',
  url: string,
  token: string,
  payload?: Record<string, unknown>,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...auth(token), ...headers },
    ...(payload === undefined ? {} : { payload }),
  });

const wash = (token: string, tier: string, amount: string, headers?: Record<string, string>) =>
  api('POST', '/laundering', token, { tier, amount }, headers);

async function setFinanzenLevel(playerId: string, lvl: number) {
  const xp = xpForLevel(app.gameParams, lvl);
  await app.prisma.playerProfession.upsert({
    where: { playerId_field: { playerId, field: 'finanzen' } },
    create: { playerId, field: 'finanzen', xp },
    update: { xp },
  });
}

/** Sets the cash of a player to `target` with an ADMIN booking (journal stays consistent). */
async function setCash(playerId: string, target: bigint) {
  const { cash } = await app.prisma.player.findUniqueOrThrow({ where: { id: playerId } });
  if (cash === target) return;
  await inJournal(
    app,
    (tx) => bookMoney(tx, { playerId, account: 'CASH', amount: target - cash, reason: 'ADMIN' }),
    { actor: { type: 'ADMIN' } },
  );
}

/**
 * Floats of game state are read raw: Prisma 6 model reads round them to ~16 significant digits
 * (TD-023), which made an exact comparison flaky depending on the random player id.
 */
async function launderingFloats(playerId: string) {
  const [row] = await app.prisma.$queryRaw<{ rate: number; roll: number | null }[]>`
    SELECT "rate", "roll" FROM "LaunderingEntry" WHERE "playerId" = ${playerId} ORDER BY "seq" LIMIT 1`;
  return row!;
}

async function heatOf(playerId: string, cityId: string): Promise<number> {
  const [row] = await app.prisma.$queryRaw<{ heat: number }[]>`
    SELECT "heat" FROM "PlayerCityHeat" WHERE "playerId" = ${playerId} AND "cityId" = ${cityId}`;
  return row?.heat ?? 0;
}

async function eventFloats(id: string) {
  const [row] = await app.prisma.$queryRaw<{ probability: number; roll: number }[]>`
    SELECT "probability", "roll" FROM "GameEvent" WHERE "id" = ${id}`;
  return row!;
}

async function expectMoneyJournalConsistent(playerId: string) {
  const p = await app.prisma.player.findUniqueOrThrow({ where: { id: playerId } });
  const sums = await app.prisma.moneyTransaction.groupBy({
    by: ['account'],
    where: { playerId },
    _sum: { amount: true },
  });
  const sum = (a: 'CASH' | 'BANK') => sums.find((s) => s.account === a)?._sum.amount ?? 0n;
  expect(sum('CASH')).toBe(p.cash);
  expect(sum('BANK')).toBe(p.bank);
}

describe('GET /laundering', () => {
  it('lists the direct tiers with unlock state, rates, caps and usage', async () => {
    const u = await createUser(app);
    const res = await api('GET', '/laundering', u.token);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      day: 0,
      finanzen: { xp: 0, level: 0, xpForNextLevel: xpForLevel(app.gameParams, 1) },
    });
    // Daily caps reset at the start of the next game day (Agent 4: countdown).
    const dayMs = app.gameParams.meta.ticks_per_day * app.world.clock.tickLengthMs;
    expect(Date.parse(body.nextDayAt)).toBe(app.world.clock.epochMs + dayMs);
    expect(body.tiers.map((t: { key: string; unlocked: boolean }) => [t.key, t.unlocked])).toEqual([
      ['gambling', true],
      ['strawman', false],
      ['shell', false],
      ['foundation', false],
    ]);
    expect(body.tiers[0]).toMatchObject({
      rateMin: 0.7,
      rateMax: 1,
      rate: null,
      dailyCap: '200000',
      usedToday: '0',
    });
    expect(body.tiers[1]).toMatchObject({ rate: 0.88, dailyCap: '1000000', minLevel: 2 });
    expect(body.tiers[2]).toMatchObject({ minAmount: '10000000' });
  });
});

describe('POST /laundering', () => {
  it('gambling: deterministic rate, both bookings and the entry as one action, Finanzen XP', async () => {
    const u = await createUser(app);
    const res = await wash(u.token, 'gambling', '150000');
    expect(res.statusCode).toBe(200);
    const body = res.json();

    const u1 = uniform(app.world.seed, 0, `gamble/${u.playerId}/1`, 0);
    const rate = gamblingRate(app.gameParams, u1);
    const credit = BigInt(Math.floor(150_000 * rate + 1e-9));
    expect(body).toMatchObject({
      tier: 'gambling',
      requested: '150000',
      accepted: '150000',
      rate,
      credit: credit.toString(),
      usedToday: '150000',
      remainingToday: '50000',
      finanzen: { xp: 15, level: 0, xpGained: 15, levelUp: false },
    });
    expect(BigInt(body.cash)).toBe(app.gameParams.player.start_cash_black - 150_000n);
    expect(BigInt(body.bank)).toBe(app.gameParams.player.start_cash_white + credit);

    const entry = await app.prisma.launderingEntry.findFirstOrThrow({ where: { playerId: u.playerId } });
    expect(entry).toMatchObject({
      tier: 'GAMBLING',
      day: 0,
      cashIn: 150_000n,
      bankCredit: credit,
      gambleNumber: 1,
    });
    expect(await launderingFloats(u.playerId)).toEqual({ rate, roll: u1 });
    const money = await app.prisma.moneyTransaction.findMany({
      where: { playerId: u.playerId, reason: 'LAUNDERING' },
      orderBy: { seq: 'asc' },
    });
    expect(money.map((m) => [m.account, m.amount, m.refId])).toEqual([
      ['CASH', -150_000n, entry.id],
      ['BANK', credit, entry.id],
    ]);
    for (const m of money) {
      expect(m).toMatchObject({
        correlationId: entry.correlationId,
        actorType: 'PLAYER',
        actorPlayerId: u.playerId,
      });
    }
    await expectMoneyJournalConsistent(u.playerId);
  });

  it('applies the daily cap per game day and resets it on the next day', async () => {
    const u = await createUser(app);
    await setCash(u.playerId, 1_000_000n);
    expect((await wash(u.token, 'gambling', '150000')).statusCode).toBe(200);
    const second = await wash(u.token, 'gambling', '100000');
    expect(second.json()).toMatchObject({ accepted: '50000', remainingToday: '0' });
    expect(second.json().rate).toBe(
      gamblingRate(app.gameParams, uniform(app.world.seed, 0, `gamble/${u.playerId}/2`, 0)),
    );
    const third = await wash(u.token, 'gambling', '1000');
    expect(third.statusCode).toBe(422);
    expect(third.json().error.code).toBe('DAILY_CAP_REACHED');

    await startTick(app, app.gameParams.meta.ticks_per_day); // next game day
    const nextDay = await wash(u.token, 'gambling', '1000');
    expect(nextDay.statusCode).toBe(200);
    expect(nextDay.json()).toMatchObject({ accepted: '1000', usedToday: '1000' });
    expect(await app.prisma.launderingEntry.count({ where: { day: 1 } })).toBe(1);
  });

  it('unlocks tiers by Finanzen level and enforces minimum amounts', async () => {
    const u = await createUser(app);
    const locked = await wash(u.token, 'strawman', '100000');
    expect(locked.statusCode).toBe(403);
    expect(locked.json().error.code).toBe('TIER_LOCKED');

    await setFinanzenLevel(u.playerId, 2);
    const ok = await wash(u.token, 'strawman', '100000');
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ accepted: '100000', rate: 0.88, credit: '88000' });

    await setFinanzenLevel(u.playerId, 10);
    await setCash(u.playerId, 200_000_000n);
    const below = await wash(u.token, 'shell', '5000000');
    expect(below.statusCode).toBe(422);
    expect(below.json().error.code).toBe('BELOW_MIN_AMOUNT');
    const shell = await wash(u.token, 'shell', '100000000');
    expect(shell.json()).toMatchObject({ accepted: '100000000', credit: '92000000' });
    await expectMoneyJournalConsistent(u.playerId);
  });

  it('refuses without enough cash, while travelling and for invalid input – without any booking', async () => {
    const u = await createUser(app);
    await setFinanzenLevel(u.playerId, 2);
    await setCash(u.playerId, 1_000n);
    const poor = await wash(u.token, 'strawman', '50000');
    expect(poor.statusCode).toBe(422);
    expect(poor.json().error.code).toBe('INSUFFICIENT_FUNDS');

    await app.prisma.player.update({ where: { id: u.playerId }, data: { status: 'TRAVELING' } });
    const busy = await wash(u.token, 'gambling', '500');
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error.code).toBe('PLAYER_BUSY');

    for (const payload of [
      { tier: 'gambling', amount: '0' },
      { tier: 'gambling', amount: '-5' },
      { tier: 'gambling', amount: 500 },
      { tier: 'casino', amount: '500' },
      { tier: 'gambling', amount: '500', extra: true },
    ]) {
      expect((await api('POST', '/laundering', u.token, payload)).statusCode).toBe(400);
    }
    expect(await app.prisma.launderingEntry.count()).toBe(0);
  });

  it('is idempotent with an Idempotency-Key and rejects a reused key with another body', async () => {
    const u = await createUser(app);
    const key = { 'idempotency-key': 'wash-1' };
    const [a, b] = await Promise.all([
      wash(u.token, 'gambling', '1000', key),
      wash(u.token, 'gambling', '1000', key),
    ]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    const again = await wash(u.token, 'gambling', '1000', key);
    expect(again.json()).toEqual(a.json());
    expect(await app.prisma.launderingEntry.count()).toBe(1);

    const reused = await wash(u.token, 'gambling', '2000', key);
    expect(reused.statusCode).toBe(409);
    expect(reused.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const bad = await wash(u.token, 'gambling', '1000', { 'idempotency-key': 'x'.repeat(101) });
    expect(bad.statusCode).toBe(400);
  });

  it('the database refuses rates above 1 and credits above the washed amount', async () => {
    const u = await createUser(app);
    const insert = (rate: number, credit: bigint) =>
      inJournal(
        app,
        (tx) => tx.$executeRaw`
          INSERT INTO "LaunderingEntry" ("id", "playerId", "tier", "day", "requested", "cashIn", "rate",
            "bankCredit", "finanzenLevel", "usedTodayBefore", "xpGained")
          VALUES (gen_random_uuid()::text, ${u.playerId}, 'STRAWMAN', 0, 100, 100, ${rate}, ${credit}, 2, 0, 1)`,
      );
    await expect(insert(1.2, 100n)).rejects.toThrow(/LaunderingEntry_rate_range/);
    await expect(insert(0.9, 101n)).rejects.toThrow(/LaunderingEntry_amounts/);
  });
});

describe('raw-SQL write paths are fail-closed (TD-022/TD-024, Agent 1)', () => {
  it('rejects LaunderingEntry, GameEvent and market updates without journal context', async () => {
    const u = await createUser(app);
    const city = await createCity(app, 'berlin');
    // LaunderingEntry: the journal head comes from the context only.
    await expect(
      app.prisma.$executeRaw`
        INSERT INTO "LaunderingEntry" ("id", "playerId", "tier", "day", "requested", "cashIn", "rate",
          "bankCredit", "finanzenLevel", "usedTodayBefore", "xpGained")
        VALUES (gen_random_uuid()::text, ${u.playerId}, 'STRAWMAN', 0, 100, 100, 0.88, 88, 2, 0, 1)`,
    ).rejects.toThrow(/JOURNAL_CONTEXT_MISSING/);
    // GameEvent via the building block, without setJournalContext.
    await expect(
      app.prisma.$transaction((tx) =>
        recordGameEvent(tx, {
          type: 'POLICE_CONTROL',
          playerId: u.playerId,
          cityId: city.id,
          probability: 0.5,
          roll: 0.1,
        }),
      ),
    ).rejects.toThrow(/JOURNAL_CONTEXT_MISSING/);
    // Market state written raw as in the tick job: without cause and context the trigger refuses.
    const gras = await createCommodity(app, 'gras');
    const market = await setMarket(app, city.id, gras.id, 500);
    await expect(
      app.prisma
        .$executeRaw`UPDATE "MarketState" SET "stock" = ${exactFloat(499.5)} WHERE "id" = ${market.id}`,
    ).rejects.toThrow(/MARKET_CONTEXT_MISSING/);
    expect(await app.prisma.launderingEntry.count()).toBe(0);
    expect(await app.prisma.gameEvent.count()).toBe(0);
    // PlayerCityHeat (addHeat) is state, not a journal: it needs no context by design.
  });
});

describe('loan shark (F-ML-10)', () => {
  it('lends only to players without assets, once, as cash', async () => {
    const u = await createUser(app);
    let status = (await api('GET', '/loan-shark', u.token)).json();
    expect(status).toMatchObject({ eligible: false, amount: '100000', repayTotal: '100000', openLoan: null });
    expect(status.conditions.assets.ok).toBe(false);
    expect((await api('POST', '/loan-shark', u.token)).json().error.code).toBe('LOAN_NOT_ELIGIBLE');

    await setCash(u.playerId, 15_000n);
    const messer = await createEquipmentType(app, 'messer', 'WEAPON');
    const weapon = await app.prisma.playerEquipment.create({
      data: { playerId: u.playerId, equipmentTypeId: messer.id },
    });
    expect((await api('GET', '/loan-shark', u.token)).json().conditions.weapons.ok).toBe(false);
    await app.prisma.playerEquipment.delete({ where: { id: weapon.id } });

    const taken = await api('POST', '/loan-shark', u.token);
    expect(taken.statusCode).toBe(201);
    expect(taken.json()).toMatchObject({
      cash: '115000',
      loan: { principal: '100000', outstanding: '100000' },
    });
    status = (await api('GET', '/loan-shark', u.token)).json();
    expect(status).toMatchObject({ eligible: false, openLoan: { outstanding: '100000' } });
    expect((await api('POST', '/loan-shark', u.token)).json().error.code).toBe('LOAN_ALREADY_OPEN');
    await expectMoneyJournalConsistent(u.playerId);
  });

  it('repays from sale revenue until the loan is closed (L-2), and forfeits it on account deletion', async () => {
    const u = await createUser(app);
    await setCash(u.playerId, 0n);
    await api('POST', '/loan-shark', u.token);
    const sale = (revenue: bigint) =>
      inJournal(
        app,
        async (tx) => {
          await bookMoney(tx, {
            playerId: u.playerId,
            account: 'CASH',
            amount: revenue,
            reason: 'TRADE_SELL',
          });
          return repayLoanFromRevenue(tx, app.gameParams, u.playerId, revenue);
        },
        { actor: { type: 'PLAYER', playerId: u.playerId } },
      );
    expect(await sale(100_000n)).toEqual({ repay: 50_000n, toPlayer: 50_000n });
    expect(await sale(300_000n)).toEqual({ repay: 50_000n, toPlayer: 250_000n });
    expect(await sale(10_000n)).toEqual({ repay: 0n, toPlayer: 10_000n });

    const loan = await app.prisma.loanSharkLoan.findFirstOrThrow({ where: { playerId: u.playerId } });
    expect(loan).toMatchObject({ outstanding: 0n, closeReason: 'REPAID' });
    const repaid = await app.prisma.moneyTransaction.aggregate({
      where: { refId: loan.id, reason: 'LOAN_REPAYMENT' },
      _sum: { amount: true },
    });
    expect(loan.repayTotal + (repaid._sum.amount ?? 0n)).toBe(loan.outstanding); // L-2
    await expectMoneyJournalConsistent(u.playerId);

    // A second loan after full repayment, then account deletion forfeits it.
    await setCash(u.playerId, 0n);
    expect((await api('POST', '/loan-shark', u.token)).statusCode).toBe(201);
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/v1/players/me',
      headers: auth(u.token),
      payload: { password: 'password-123' },
    });
    expect(del.statusCode).toBe(204);
    const forfeited = await app.prisma.loanSharkLoan.findFirstOrThrow({
      where: { playerId: u.playerId, closeReason: 'FORFEITED' },
    });
    expect(forfeited.outstanding).toBe(100_000n);
  });
});

describe('police control (F-TRV-06)', () => {
  async function carrier(cash: bigint) {
    const u = await createUser(app);
    const city = await createCity(app, 'muenchen');
    const kokain = await createCommodity(app, 'kokain');
    await addLot(app, u.playerId, kokain.id, 200, 1_000_000n);
    await setCash(u.playerId, cash);
    return { u, city };
  }
  const control = (
    playerId: string,
    cityId: string,
    over: Partial<Parameters<typeof resolvePoliceControl>[2]>,
  ) =>
    inJournal(app, (tx) =>
      resolvePoliceControl(tx, app.gameParams, {
        playerId,
        cityId,
        probability: 0.3,
        roll: 0.1,
        // EX-TRV-03: mean police strength of Rotterdam and München
        policeAvg: (app.gameParams.city.rotterdam!.police + app.gameParams.city.muenchen!.police) / 2,
        lSchmuggel: 4,
        decision: 'COOPERATE',
        ...over,
      }),
    );

  it('confiscates all carried cash and goods, adds heat, keeps the bank account', async () => {
    const { u, city } = await carrier(500_000n);
    const before = await app.prisma.player.findUniqueOrThrow({ where: { id: u.playerId } });
    const r = await control(u.playerId, city.id, {});
    expect(r).toMatchObject({ controlled: true, confiscated: { cash: 500_000n, goods: { kokain: 200 } } });
    const after = await app.prisma.player.findUniqueOrThrow({ where: { id: u.playerId } });
    expect(after.cash).toBe(0n);
    expect(after.bank).toBe(before.bank);
    expect(await app.prisma.inventoryLot.count({ where: { playerId: u.playerId } })).toBe(0);
    const moves = await app.prisma.inventoryMovement.findMany({ where: { reason: 'CONFISCATION' } });
    expect(moves.map((m) => [m.delta, m.quantityAfter, m.refId])).toEqual([[-200, 0, r.eventId]]);
    expect(await heatOf(u.playerId, city.id)).toBe(app.gameParams.travel.heat_on_bust);
    const event = await app.prisma.gameEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    expect(event).toMatchObject({ type: 'POLICE_CONTROL', occurred: true });
    expect(await eventFloats(r.eventId)).toEqual({ probability: 0.3, roll: 0.1 });
    await expectMoneyJournalConsistent(u.playerId);
  });

  it('journals a missed control without effect and resolves bribes', async () => {
    const { u, city } = await carrier(2_000_000n);
    const miss = await control(u.playerId, city.id, { roll: 0.9 });
    expect(miss).toMatchObject({ controlled: false });
    expect((await app.prisma.gameEvent.findUniqueOrThrow({ where: { id: miss.eventId } })).occurred).toBe(
      false,
    );

    // EX-TRV-03: bribe 1 300 000 ct, chance 0.3475 – success keeps goods and the rest.
    const ok = await control(u.playerId, city.id, { decision: 'BRIBE', bribeRoll: 0.2 });
    expect(ok).toMatchObject({ controlled: true, bribePaid: 1_300_000n, confiscated: null });
    expect((await app.prisma.player.findUniqueOrThrow({ where: { id: u.playerId } })).cash).toBe(700_000n);

    // Not enough cash for another bribe.
    await expect(control(u.playerId, city.id, { decision: 'BRIBE', bribeRoll: 0.2 })).rejects.toMatchObject({
      code: 'BRIBE_NOT_POSSIBLE',
    });
    // Failed bribe: cost is gone, the rest is confiscated.
    await setCash(u.playerId, 2_000_000n);
    const failed = await control(u.playerId, city.id, { decision: 'BRIBE', bribeRoll: 0.9 });
    expect(failed).toMatchObject({
      bribePaid: 1_300_000n,
      confiscated: { cash: 700_000n, goods: { kokain: 200 } },
    });
    await expectMoneyJournalConsistent(u.playerId);
  });
});

describe('"Papers" in the tick job (F-ML-09)', () => {
  it('rolls once per game day for W4 users and confiscates from the bank account on a hit', async () => {
    const u = await createUser(app);
    const city = await createCity(app, 'berlin');
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: city.id } });
    await setFinanzenLevel(u.playerId, 15);
    await setCash(u.playerId, 100_000_000n);
    await startTick(app, 100);
    const res = await wash(u.token, 'foundation', '100000000');
    expect(res.json()).toMatchObject({ credit: '95000000' });

    const day = app.gameParams.meta.ticks_per_day;
    const p = app.gameParams.laundering.tiers.foundation.papers_probability_per_day;
    // Find seeds with and without a revelation for this player at the day boundary.
    const roll = (s: string, t: number) => uniform(s, t, `papers/${u.playerId}`, 0);
    let hit = '';
    let miss = '';
    for (let i = 0; !hit || !miss; i++) {
      const s = `papers-test-${i}`;
      if (!miss && roll(s, day) >= p && roll(s, day + 1) >= p) miss = s;
      if (!hit && roll(s, 2 * day) < p) hit = s;
    }
    const world = (seed: string): WorldRuntime => ({ ...app.world, seed });

    await processTick(app.prisma, app.gameParams, world(miss), day);
    let events = await app.prisma.gameEvent.findMany({ where: { type: 'PAPERS' } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ occurred: false, tick: day, actorType: 'SYSTEM' });
    expect(await eventFloats(events[0]!.id)).toEqual({ probability: p, roll: roll(miss, day) });
    const bankBefore = (await app.prisma.player.findUniqueOrThrow({ where: { id: u.playerId } })).bank;
    expect(await processTick(app.prisma, app.gameParams, world(miss), day + 1)).toBe(true);
    expect(await app.prisma.gameEvent.count({ where: { type: 'PAPERS' } })).toBe(1); // not a day boundary

    await processTick(app.prisma, app.gameParams, world(hit), 2 * day);
    events = await app.prisma.gameEvent.findMany({ where: { type: 'PAPERS' }, orderBy: { seq: 'asc' } });
    expect(events.at(-1)).toMatchObject({ occurred: true, tick: 2 * day });
    const confiscated = 23_750_000n; // ⌈0.25 · 95 000 000⌉
    expect((await app.prisma.player.findUniqueOrThrow({ where: { id: u.playerId } })).bank).toBe(
      bankBefore - confiscated,
    );
    expect(await heatOf(u.playerId, city.id)).toBe(app.gameParams.laundering.tiers.foundation.papers_heat);
    await expectMoneyJournalConsistent(u.playerId);
  });

  it('puts the heat into the destination city while the player travels (Agent 2, #52)', async () => {
    const u = await createUser(app);
    const from = await createCity(app, 'berlin');
    const to = await createCity(app, 'muenchen');
    await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: from.id } });
    await setFinanzenLevel(u.playerId, 15);
    await setCash(u.playerId, 100_000_000n);
    await startTick(app, 100);
    expect((await wash(u.token, 'foundation', '100000000')).statusCode).toBe(200);
    // On the road: no current city, a trip to München in progress.
    await app.prisma.player.update({
      where: { id: u.playerId },
      data: { currentCityId: null, status: 'TRAVELING' },
    });
    await app.prisma.travel.create({
      data: {
        playerId: u.playerId,
        fromCityId: from.id,
        toCityId: to.id,
        arrivesAt: new Date(Date.now() + 3_600_000),
      },
    });

    const day = app.gameParams.meta.ticks_per_day;
    const p = app.gameParams.laundering.tiers.foundation.papers_probability_per_day;
    let hit = '';
    for (let i = 0; !hit; i++)
      if (uniform(`travel-papers-${i}`, day, `papers/${u.playerId}`, 0) < p) hit = `travel-papers-${i}`;
    await processTick(app.prisma, app.gameParams, { ...app.world, seed: hit }, day);

    const event = await app.prisma.gameEvent.findFirstOrThrow({ where: { type: 'PAPERS' } });
    expect(event).toMatchObject({ occurred: true, cityId: to.id });
    expect(await heatOf(u.playerId, to.id)).toBe(app.gameParams.laundering.tiers.foundation.papers_heat);
    expect(await heatOf(u.playerId, from.id)).toBe(0);
    await expectMoneyJournalConsistent(u.playerId);
  });
});
