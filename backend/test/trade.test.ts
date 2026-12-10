import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buyCost,
  loanSharkRepay,
  loanSharkRepayTotal,
  maxOrder,
  sellRevenue,
  spoiledQuantity,
  spread,
  targetStock,
  tradeHeat,
  xpGain,
} from '../src/domain/index.js';
import { bookMoney } from '../src/modules/money/ledger.js';
import { readMarketStates } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import {
  addLot,
  auth,
  createCity,
  createCommodity,
  createUser,
  inJournal,
  setMarket,
  setMoney,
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

type Body = Record<string, unknown>;
const post = (token: string, payload: Body, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/trade', headers: { ...auth(token), ...headers }, payload });
const quote = (token: string, slug: string, query: string) =>
  app.inject({ method: 'GET', url: `/api/v1/cities/${slug}/market/quote?${query}`, headers: auth(token) });

/** A player standing in Pleitenberg (berlin) with a market for gras at `stock` (default: target stock). */
async function setup(stock?: number, good = 'gras') {
  const u = await createUser(app);
  const city = await createCity(app, 'berlin');
  const commodity = await createCommodity(app, good);
  const S = stock ?? targetStock(app.gameParams, 'berlin', good);
  await setMarket(app, city.id, commodity.id, S);
  await app.prisma.player.update({ where: { id: u.playerId }, data: { currentCityId: city.id } });
  return { u, city, commodity, S };
}

async function marketStock() {
  return (await readMarketStates(app.prisma))[0]!.stock;
}

async function heatOf(playerId: string, cityId: string): Promise<number> {
  const [row] = await app.prisma.$queryRaw<{ heat: number }[]>`
    SELECT "heat" FROM "PlayerCityHeat" WHERE "playerId" = ${playerId} AND "cityId" = ${cityId}`;
  return row?.heat ?? 0;
}

async function expectJournalsConsistent(playerId: string) {
  const p = await app.prisma.player.findUniqueOrThrow({ where: { id: playerId } });
  const money = await app.prisma.moneyTransaction.groupBy({
    by: ['account'],
    where: { playerId },
    _sum: { amount: true },
  });
  const sum = (a: 'CASH' | 'BANK') => money.find((m) => m.account === a)?._sum.amount ?? 0n;
  expect([sum('CASH'), sum('BANK')]).toEqual([p.cash, p.bank]);
  const moves = await app.prisma.inventoryMovement.groupBy({
    by: ['commodityId'],
    where: { playerId },
    _sum: { delta: true },
  });
  for (const m of moves) {
    const lots = await app.prisma.inventoryLot.aggregate({
      where: { playerId, commodityId: m.commodityId },
      _sum: { quantity: true },
    });
    expect(m._sum.delta ?? 0).toBe(lots._sum.quantity ?? 0);
  }
}

describe('POST /trade – buy', () => {
  it('books trade, money (cash first), market, stack, heat and XP as one action', async () => {
    const { u, city, commodity, S } = await setup();
    await setMoney(app, u.playerId, { cash: 1_000n, bank: 10_000_000n });
    const p = app.gameParams;
    const { cost, S: after } = buyCost(p, 'berlin', 'gras', { S, x: 0 }, 20, 0);

    const res = await post(u.token, {
      cityId: city.id,
      commodityId: commodity.id,
      side: 'BUY',
      quantity: 20,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.transaction).toMatchObject({ side: 'BUY', quantity: 20, total: cost.toString() });
    expect(body.loanRepayment).toBe('0');
    expect(body.player).toMatchObject({ cash: '0', bank: (10_001_000n - cost).toString() });
    expect(body.inventory.items).toEqual([expect.objectContaining({ quantity: 20 })]);

    const trade = await app.prisma.tradeTransaction.findFirstOrThrow();
    const money = await app.prisma.moneyTransaction.findMany({
      where: { reason: 'TRADE_BUY' },
      orderBy: { seq: 'asc' },
    });
    expect(money.map((m) => [m.account, m.amount, m.refId])).toEqual([
      ['CASH', -1_000n, trade.id],
      ['BANK', -(cost - 1_000n), trade.id],
    ]);
    expect(await marketStock()).toBe(after);
    const change = await app.prisma.marketStateChange.findFirstOrThrow({ where: { cause: 'TRADE' } });
    expect(change).toMatchObject({ refId: trade.id, detail: { q: 20, l_handel: 0, spread: spread(p, 0) } });
    const lot = await app.prisma.inventoryLot.findFirstOrThrow();
    expect(lot).toMatchObject({ quantity: 20, costBasis: cost, acquiredTick: 0 });
    const move = await app.prisma.inventoryMovement.findFirstOrThrow({ where: { reason: 'TRADE_BUY' } });
    expect(move).toMatchObject({ delta: 20, quantityAfter: 20, refId: trade.id });
    // One action: every journal row shares the correlationId (X-03).
    const ids = new Set([trade, ...money, change, move].map((r) => r.correlationId));
    expect(ids.size).toBe(1);
    expect(await heatOf(u.playerId, city.id)).toBe(tradeHeat(p, 0, cost, 'gras'));
    const xp = await app.prisma.playerProfession.findUniqueOrThrow({
      where: { playerId_field: { playerId: u.playerId, field: 'handel' } },
    });
    expect(xp.xp).toBe(xpGain(p, { field: 'handel', volumeCt: cost }));
    await expectJournalsConsistent(u.playerId);
  });

  it('refuses without effect: not in city, busy, no market, too large, capacity, funds, price change', async () => {
    const { u, city, commodity } = await setup(20);
    const base = { cityId: city.id, commodityId: commodity.id, side: 'BUY', quantity: 5 };
    const code = async (payload: Body) => (await post(u.token, payload)).json().error;

    const tooLarge = await code({ ...base, quantity: 19 });
    expect(tooLarge).toMatchObject({
      code: 'ORDER_TOO_LARGE',
      details: { maxOrder: maxOrder(app.gameParams, 20) },
    });

    const sternenstaub = await createCommodity(app, 'sternenstaub');
    await setMarket(app, city.id, sternenstaub.id, 100);
    expect((await code({ ...base, commodityId: sternenstaub.id })).code).toBe('MARKET_NOT_FOUND');

    const { cost } = buyCost(app.gameParams, 'berlin', 'gras', { S: 20, x: 0 }, 5, 0);
    expect((await code({ ...base, expectedTotal: (cost / 2n).toString() })).code).toBe('PRICE_CHANGED');

    await setMoney(app, u.playerId, { cash: cost - 1n, bank: 0n });
    expect((await code(base)).code).toBe('INSUFFICIENT_FUNDS');

    await setMoney(app, u.playerId, { cash: 100_000_000n });
    const big = await createCommodity(app, 'kokain');
    await setMarket(app, city.id, big.id, 1_000_000);
    const capacity = app.gameParams.player.backpack_capacity / app.gameParams.goods.kokain!.volume;
    expect((await code({ ...base, commodityId: big.id, quantity: capacity + 1 })).code).toBe(
      'INSUFFICIENT_CAPACITY',
    );

    await app.prisma.player.update({ where: { id: u.playerId }, data: { status: 'TRAVELING' } });
    expect((await code(base)).code).toBe('PLAYER_BUSY');
    await app.prisma.player.update({
      where: { id: u.playerId },
      data: { status: 'IDLE', currentCityId: null },
    });
    expect((await code(base)).code).toBe('NOT_IN_CITY');

    for (const bad of [
      { ...base, quantity: 0 },
      { ...base, quantity: 1.5 },
      { ...base, side: 'STEAL' },
      { ...base, x: 1 },
    ]) {
      expect((await post(u.token, bad)).statusCode).toBe(400);
    }
    expect(await app.prisma.tradeTransaction.count()).toBe(0);
    expect(await marketStock()).toBe(20);
  });

  it('serialises parallel orders on one market and is idempotent with a key', async () => {
    const { u, city, commodity, S } = await setup();
    const order = { cityId: city.id, commodityId: commodity.id, side: 'BUY', quantity: 7 };
    const [a, b] = await Promise.all([post(u.token, order), post(u.token, order)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    const first = buyCost(app.gameParams, 'berlin', 'gras', { S, x: 0 }, 7, 0);
    const second = buyCost(app.gameParams, 'berlin', 'gras', { S: first.S, x: 0 }, 7, 0);
    expect([a.json().transaction.total, b.json().transaction.total].sort()).toEqual(
      [first.cost.toString(), second.cost.toString()].sort(),
    );
    expect(await marketStock()).toBe(second.S);

    const key = { 'idempotency-key': 'buy-1' };
    const once = await post(u.token, order, key);
    const twice = await post(u.token, order, key);
    expect(twice.json()).toEqual(once.json());
    expect(await app.prisma.tradeTransaction.count()).toBe(3);
    await expectJournalsConsistent(u.playerId);
  });
});

describe('POST /trade – sell', () => {
  it('sells FIFO as black money, repays the loan shark and books the market', async () => {
    const { u, city, commodity, S } = await setup();
    await setMoney(app, u.playerId, { cash: 0n });
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/loan-shark', headers: auth(u.token) })).statusCode,
    ).toBe(201);
    await addLot(app, u.playerId, commodity.id, 10, 5_000n);
    await addLot(app, u.playerId, commodity.id, 10, 9_000n);

    const { revenue, S: after } = sellRevenue(app.gameParams, 'berlin', 'gras', { S, x: 0 }, 15, 0);
    const res = await post(u.token, {
      cityId: city.id,
      commodityId: commodity.id,
      side: 'SELL',
      quantity: 15,
    });
    expect(res.statusCode).toBe(200);
    const repay = loanSharkRepay(app.gameParams, revenue, loanSharkRepayTotal(app.gameParams)).repay;
    expect(res.json()).toMatchObject({
      transaction: { side: 'SELL', quantity: 15, total: revenue.toString() },
      loanRepayment: repay.toString(),
      player: { cash: (app.gameParams.loan_shark.amount + revenue - repay).toString() },
    });
    expect(await marketStock()).toBe(after);
    // FIFO: the older stack is gone, the newer one goes on with 5 units and its share of the cost.
    const lots = await app.prisma.inventoryLot.findMany();
    expect(lots.map((l) => [l.quantity, l.costBasis])).toEqual([[5, 4_500n]]);
    await expectJournalsConsistent(u.playerId);
  });

  it('applies lazy spoilage: shown effective, booked when the stack is touched', async () => {
    const { u, city, commodity } = await setup(undefined, 'pilze');
    await addLot(app, u.playerId, commodity.id, 100, 10_000n, 0);
    const day = app.gameParams.meta.ticks_per_day;
    await startTick(app, day);
    const eff = spoiledQuantity(app.gameParams, 100, 'pilze', day); // EX-TRD-04: 74
    const inv = (
      await app.inject({ method: 'GET', url: '/api/v1/inventory', headers: auth(u.token) })
    ).json();
    expect(inv.items[0].quantity).toBe(eff);
    expect(await app.prisma.inventoryLot.count({ where: { quantity: 100 } })).toBe(1); // not written on read

    const tooMany = await post(u.token, {
      cityId: city.id,
      commodityId: commodity.id,
      side: 'SELL',
      quantity: eff + 1,
    });
    expect(tooMany.json().error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { owned: eff } });
    expect(
      (await post(u.token, { cityId: city.id, commodityId: commodity.id, side: 'SELL', quantity: 50 }))
        .statusCode,
    ).toBe(200);

    const moves = await app.prisma.inventoryMovement.findMany({
      where: { playerId: u.playerId },
      orderBy: { seq: 'asc' },
    });
    expect(moves.map((m) => [m.reason, m.delta, m.quantityAfter])).toEqual([
      ['ADMIN', 100, 100],
      ['SPOILAGE', eff - 100, eff],
      ['TRADE_SELL', -50, eff - 50],
    ]);
    const lot = await app.prisma.inventoryLot.findFirstOrThrow();
    expect(lot).toMatchObject({ quantity: eff - 50, acquiredTick: day });
    await expectJournalsConsistent(u.playerId);
  });
});

describe('GET /cities/:slug/market/quote', () => {
  it('returns the exact order price and what limits the quantity', async () => {
    const { u, city, commodity, S } = await setup();
    const p = app.gameParams;
    const q = (query: string) =>
      quote(u.token, 'berlin', `commodityId=${commodity.id}&${query}`).then((r) => r.json());

    const buy = await q('side=BUY&quantity=12');
    const { cost } = buyCost(p, 'berlin', 'gras', { S, x: 0 }, 12, 0);
    expect(buy).toMatchObject({
      total: cost.toString(),
      unitPrice: (cost / 12n).toString(),
      spread: spread(p, 0),
    });
    expect(buy.limitedBy).toBe('CAPACITY'); // 60 VE backpack, plenty of stock and start capital
    expect(buy.maxQuantity).toBe(p.player.backpack_capacity / p.goods.gras!.volume);

    await setMoney(app, u.playerId, { cash: cost, bank: 0n });
    expect(await q('side=BUY')).toMatchObject({ limitedBy: 'CASH', maxQuantity: 12 });

    // The order costs exactly what the quote said.
    const order = await post(u.token, {
      cityId: city.id,
      commodityId: commodity.id,
      side: 'BUY',
      quantity: 12,
      expectedTotal: cost.toString(),
    });
    expect(order.json().transaction.total).toBe(cost.toString());

    expect(await q('side=SELL')).toMatchObject({ limitedBy: 'OWNED', maxQuantity: 12 });

    const small = await createCommodity(app, 'kokain');
    await setMarket(app, city.id, small.id, 20);
    await setMoney(app, u.playerId, { cash: 100_000_000n });
    const stock = await quote(u.token, 'berlin', `commodityId=${small.id}&side=BUY`).then((r) => r.json());
    expect(stock).toMatchObject({ limitedBy: 'STOCK', maxQuantity: maxOrder(p, 20) });
    expect((await quote(u.token, 'atlantis', `commodityId=${small.id}&side=BUY`)).statusCode).toBe(404);
  });

  it('previews the payment split of a purchase and the loan repayment of a sale', async () => {
    const { u, city, commodity, S } = await setup();
    const p = app.gameParams;
    const q = (query: string) =>
      quote(u.token, 'berlin', `commodityId=${commodity.id}&${query}`).then((r) => r.json());
    const { cost } = buyCost(p, 'berlin', 'gras', { S, x: 0 }, 10, 0);

    // Part of the price from black money, the rest from the bank account – as the order books it.
    const cash = cost / 3n;
    await setMoney(app, u.playerId, { cash, bank: cost });
    const buy = await q('side=BUY&quantity=10');
    expect(buy).toMatchObject({
      payment: { cash: cash.toString(), bank: (cost - cash).toString() },
      loanRepayment: null,
    });
    expect(await q('side=BUY')).toMatchObject({ payment: null, loanRepayment: null });
    await post(u.token, { cityId: city.id, commodityId: commodity.id, side: 'BUY', quantity: 10 });
    const booked = await app.prisma.moneyTransaction.findMany({
      where: { playerId: u.playerId, reason: 'TRADE_BUY' },
      orderBy: { seq: 'asc' },
    });
    expect(booked.map((m) => [m.account, -m.amount])).toEqual([
      ['CASH', cash],
      ['BANK', cost - cash],
    ]);

    // Without a loan nothing is repaid; with one the preview equals the booked repayment.
    const S1 = await marketStock();
    const { revenue } = sellRevenue(p, 'berlin', 'gras', { S: S1, x: 0 }, 4, 0);
    expect(await q('side=SELL&quantity=4')).toMatchObject({ payment: null, loanRepayment: '0' });
    await setMoney(app, u.playerId, { cash: 0n, bank: 0n });
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/loan-shark', headers: auth(u.token) })).statusCode,
    ).toBe(201);
    const repay = loanSharkRepay(p, revenue, loanSharkRepayTotal(p)).repay;
    const sell = await q('side=SELL&quantity=4');
    expect(sell).toMatchObject({ total: revenue.toString(), loanRepayment: repay.toString() });
    const order = await post(u.token, {
      cityId: city.id,
      commodityId: commodity.id,
      side: 'SELL',
      quantity: 4,
    });
    expect(order.json()).toMatchObject({ loanRepayment: sell.loanRepayment });
    await expectJournalsConsistent(u.playerId);
  });
});

describe('G-8: balance chain and projection check in the database', () => {
  it('refuses broken chains, bookings for deleted players and direct balance updates', async () => {
    const u = await createUser(app);
    await expect(
      inJournal(app, (tx) =>
        tx.moneyTransaction.create({
          data: { playerId: u.playerId, account: 'CASH', amount: 1n, balanceAfter: 999n, reason: 'ADMIN' },
        }),
      ),
    ).rejects.toThrow(/MONEY_CHAIN_BROKEN/);
    await expect(
      app.prisma.player.update({ where: { id: u.playerId }, data: { cash: { increment: 1 } } }),
    ).rejects.toThrow(/MONEY_PROJECTION_MISMATCH/);
    await expect(
      inJournal(app, (tx) => tx.clan.create({ data: { name: 'Clan X', tag: 'XXX', treasuryCash: 5n } })),
    ).rejects.toThrow(/CLAN_PROJECTION_MISMATCH/);

    const del = await app.inject({
      method: 'DELETE',
      url: '/api/v1/players/me',
      headers: auth(u.token),
      payload: { password: 'password-123' },
    });
    expect(del.statusCode).toBe(204);
    await expect(
      inJournal(app, (tx) =>
        bookMoney(tx, { playerId: u.playerId, account: 'CASH', amount: 1n, reason: 'ADMIN' }),
      ),
    ).rejects.toThrow(/PLAYER_DELETED/);
  });
});
