/**
 * Buying and selling goods (T-106, trade.md F-TRD-01…06, order flow §5, edge cases §6), TD-025.
 *
 * One order = one action of the player in one transaction (TD-022): TradeTransaction, money (black money
 * first, sales always as black money), loan repayment (F-ML-10), market stock (journal cause TRADE with
 * refId and detail), stacks and inventory movement, heat (F-TRD-05) and Handel XP (F-PRF-02) – all under
 * one correlationId (invariant X-03). Orders are serialised per market (row lock, §5).
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  buyCost,
  calendarDemand,
  calendarEffects,
  carryCapacity,
  level,
  markets,
  maxOrder,
  sellRevenue,
  spread,
  tickDate,
  xpGain,
  type GameParameters,
  type MarketMods,
  type TradeMarket,
} from '../../domain/index.js';
import { AppError } from '../../lib/errors.js';
import { exactFloat } from '../../lib/float.js';
import { activeVehicleSlug, getInventory } from '../inventory/inventory.service.js';
import { setJournalContext } from '../journal/context.js';
import { addHeat } from '../player/heat.js';
import { previewLoanRepayment, repayLoanFromRevenue } from '../laundering/loan-shark.service.js';
import { addProfessionXp, professionXp } from '../laundering/professions.service.js';
import { bookMoney, payCashFirst, splitPayment } from '../money/ledger.js';
import { getPlayerProfileById } from '../player/player.service.js';
import { setMarketChangeContext } from '../world/market-journal.js';
import { currentTick, type WorldRuntime } from '../world/world-clock.js';
import { effectiveQuantity, effectiveTotal, playerLots, takeFifo } from './lots.js';

type Db = Prisma.TransactionClient | PrismaClient;
export type TradeSide = 'BUY' | 'SELL';

interface MarketRow {
  id: string;
  cityId: string;
  commodityId: string;
  city: string;
  good: string;
  stock: number;
  noise: number;
  activeEvent: string | null;
}

/** Market of a city and good, read bit-exactly (TD-023); `lock` serialises orders on it. */
async function readMarket(
  db: Db,
  params: GameParameters,
  cityId: string,
  commodityId: string,
  lock: boolean,
) {
  const rows = lock
    ? await db.$queryRaw<MarketRow[]>`
        SELECT m."id", m."cityId", m."commodityId", c."slug" AS "city", g."slug" AS "good", m."stock", m."noise", m."activeEvent"
        FROM "MarketState" m JOIN "City" c ON c."id" = m."cityId" JOIN "Commodity" g ON g."id" = m."commodityId"
        WHERE m."cityId" = ${cityId} AND m."commodityId" = ${commodityId}
        FOR UPDATE OF m`
    : await db.$queryRaw<MarketRow[]>`
        SELECT m."id", m."cityId", m."commodityId", c."slug" AS "city", g."slug" AS "good", m."stock", m."noise", m."activeEvent"
        FROM "MarketState" m JOIN "City" c ON c."id" = m."cityId" JOIN "Commodity" g ON g."id" = m."commodityId"
        WHERE m."cityId" = ${cityId} AND m."commodityId" = ${commodityId}`;
  const m = rows[0];
  const valid = m !== undefined && markets(params, 'all').some(([c, g]) => c === m.city && g === m.good);
  if (!valid) throw new AppError(404, 'MARKET_NOT_FOUND', 'This good is not traded in this city');
  return m;
}

/**
 * The market as the trade formulas see it at `tick`: stock, noise and the demand/supply multipliers
 * M_d, M_s of a random market event (F-ECO-09) and of the calendar events active on the tick's date
 * (F-CTY-04, M_d ← M_d · ∏ f_{e,g}; same order as the simulation: event first, then calendar).
 */
function tradeMarket(
  params: GameParameters,
  world: WorldRuntime,
  tick: number,
  m: MarketRow,
): { market: TradeMarket; calendar: number } {
  const event = m.activeEvent === null ? undefined : params.events[m.activeEvent];
  const calendar = calendarDemand(calendarEffects(params, tickDate(world.clock, tick)), m.city, m.good);
  const mods: MarketMods | undefined =
    event || calendar !== 1
      ? { demand: (event?.demand_mult ?? 1) * calendar, supply: event?.supply_mult ?? 1 }
      : undefined;
  return { market: mods ? { S: m.stock, x: m.noise, mods } : { S: m.stock, x: m.noise }, calendar };
}

async function handelLevel(db: Db, params: GameParameters, playerId: string) {
  return level(params, await professionXp(db, playerId, 'handel'));
}

/** Free cargo space in volume units (F-TRD-06) with effective quantities (F-TRD-04). */
async function freeCapacity(db: Db, params: GameParameters, playerId: string, tick: number) {
  const [lots, vehicle] = await Promise.all([playerLots(db, playerId), activeVehicleSlug(db, playerId)]);
  const used = lots.reduce(
    (sum, l) => sum + effectiveQuantity(params, l, tick) * params.goods[l.slug]!.volume,
    0,
  );
  return carryCapacity(params, vehicle) - used;
}

/** Largest q ≤ upper with buyCost(q) ≤ funds (buyCost is monotonic in q). */
function affordable(
  params: GameParameters,
  row: MarketRow,
  market: TradeMarket,
  lHandel: number,
  upper: number,
  funds: bigint,
) {
  let lo = 0;
  let hi = upper;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (buyCost(params, row.city, row.good, market, mid, lHandel).cost <= funds) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export type LimitedBy = 'STOCK' | 'CAPACITY' | 'CASH' | 'OWNED';

/**
 * GET /cities/:slug/market/quote: exact price for a quantity with the current market state and the
 * player's Handel level (same functions as the order, §6), plus the largest possible quantity and what
 * limits it.
 */
export async function quoteTrade(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
  q: { citySlug: string; commodityId: string; side: TradeSide; quantity?: number },
) {
  const city = await prisma.city.findUnique({ where: { slug: q.citySlug }, select: { id: true } });
  if (!city) throw new AppError(404, 'CITY_NOT_FOUND', 'City does not exist');
  const row = await readMarket(prisma, params, city.id, q.commodityId, false);
  const [tick, lHandel, player] = await Promise.all([
    currentTick(prisma),
    handelLevel(prisma, params, playerId),
    prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { cash: true, bank: true } }),
  ]);
  const { market } = tradeMarket(params, world, tick, row);

  let maxQuantity: number;
  let limitedBy: LimitedBy;
  if (q.side === 'BUY') {
    const stockMax = Math.max(0, maxOrder(params, market.S));
    const capMax = Math.max(
      0,
      Math.floor((await freeCapacity(prisma, params, playerId, tick)) / params.goods[row.good]!.volume),
    );
    const cashMax = affordable(params, row, market, lHandel, stockMax, player.cash + player.bank);
    maxQuantity = Math.min(stockMax, capMax, cashMax);
    limitedBy = maxQuantity === stockMax ? 'STOCK' : maxQuantity === capMax ? 'CAPACITY' : 'CASH';
  } else {
    maxQuantity = effectiveTotal(params, await playerLots(prisma, playerId, q.commodityId), tick);
    limitedBy = 'OWNED';
  }

  let total: bigint | null = null;
  if (q.quantity !== undefined) {
    if (q.side === 'SELL')
      total = sellRevenue(params, row.city, row.good, market, q.quantity, lHandel).revenue;
    else if (q.quantity <= maxOrder(params, market.S))
      total = buyCost(params, row.city, row.good, market, q.quantity, lHandel).cost;
  }
  // What the order would book (Agent 4): payment split of a purchase, loan repayment of a sale.
  // Same rules as executeTrade; null without a total, a purchase beyond cash + bank has no split.
  const payment =
    q.side === 'BUY' && total !== null && total <= player.cash + player.bank
      ? splitPayment(player.cash, total)
      : null;
  const loanRepayment =
    q.side === 'SELL' && total !== null
      ? (await previewLoanRepayment(prisma, params, playerId, total)).repay
      : null;
  return {
    side: q.side,
    quantity: q.quantity ?? null,
    total,
    payment,
    loanRepayment,
    unitPrice: total === null || q.quantity === undefined ? null : total / BigInt(q.quantity),
    maxQuantity,
    limitedBy,
    spread: spread(params, lHandel),
    stock: market.S,
  };
}

export interface TradeOrder {
  readonly cityId: string;
  readonly commodityId: string;
  readonly side: TradeSide;
  readonly quantity: number;
  /** The total from the quote; the order is refused if the price moved beyond trade.slippage_tolerance. */
  readonly expectedTotal?: bigint;
}

/** POST /trade (inside the caller's transaction, runCommand). */
export async function executeTrade(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
  o: TradeOrder,
) {
  const [player] = await tx.$queryRaw<
    { status: string; currentCityId: string | null; cash: bigint; bank: bigint }[]
  >`
    SELECT "status", "currentCityId", "cash", "bank" FROM "Player" WHERE "id" = ${playerId} FOR UPDATE`;
  if (!player) throw new AppError(404, 'PLAYER_NOT_FOUND', 'Player does not exist');
  if (player.status !== 'IDLE')
    throw new AppError(409, 'PLAYER_BUSY', 'Trading is only possible while not travelling or busy');
  if (player.currentCityId !== o.cityId)
    throw new AppError(409, 'NOT_IN_CITY', 'You can only trade in the city you are in');

  const row = await readMarket(tx, params, o.cityId, o.commodityId, true);
  const tick = await currentTick(tx);
  const { market, calendar } = tradeMarket(params, world, tick, row);
  const lHandel = await handelLevel(tx, params, playerId);
  const s = spread(params, lHandel);
  const tolerance = params.trade.slippage_tolerance;
  const good = params.goods[row.good]!;
  const q = o.quantity;
  let total: bigint;
  let newStock: number;

  if (o.side === 'BUY') {
    const mo = maxOrder(params, market.S);
    if (q > mo) {
      throw new AppError(
        422,
        'ORDER_TOO_LARGE',
        `At most ${Math.max(0, mo)} units can be bought here at once`,
        {
          maxOrder: Math.max(0, mo),
        },
      );
    }
    if (q * good.volume > (await freeCapacity(tx, params, playerId, tick))) {
      throw new AppError(422, 'INSUFFICIENT_CAPACITY', 'Not enough cargo space');
    }
    ({ cost: total, S: newStock } = buyCost(params, row.city, row.good, market, q, lHandel));
    if (o.expectedTotal !== undefined && Number(total) > Number(o.expectedTotal) * (1 + tolerance)) {
      throw new AppError(409, 'PRICE_CHANGED', 'The price changed beyond your slippage tolerance', {
        total: total.toString(),
      });
    }
    if (total > player.cash + player.bank) throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Not enough money');
  } else {
    const owned = effectiveTotal(params, await playerLots(tx, playerId, o.commodityId), tick);
    if (q > owned) throw new AppError(422, 'INSUFFICIENT_STOCK', 'You do not own that many units', { owned });
    ({ revenue: total, S: newStock } = sellRevenue(params, row.city, row.good, market, q, lHandel));
    if (o.expectedTotal !== undefined && Number(total) < Number(o.expectedTotal) * (1 - tolerance)) {
      throw new AppError(409, 'PRICE_CHANGED', 'The price changed beyond your slippage tolerance', {
        total: total.toString(),
      });
    }
  }

  await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId } });
  const tradeId = randomUUID();
  const transaction = await tx.tradeTransaction.create({
    data: {
      id: tradeId,
      playerId,
      cityId: o.cityId,
      commodityId: o.commodityId,
      side: o.side,
      quantity: q,
      unitPrice: total / BigInt(q),
      total,
    },
    select: {
      id: true,
      cityId: true,
      commodityId: true,
      side: true,
      quantity: true,
      unitPrice: true,
      total: true,
      createdAt: true,
    },
  });

  let loanRepayment = 0n;
  if (o.side === 'BUY') {
    // Black money first, the rest from the bank account (trade.md §5/§6).
    await payCashFirst(tx, { playerId, cash: player.cash, total, reason: 'TRADE_BUY', refId: tradeId });
    const stored = (await playerLots(tx, playerId, o.commodityId)).reduce((sum, l) => sum + l.quantity, 0);
    await tx.inventoryLot.create({
      data: { playerId, commodityId: o.commodityId, quantity: q, costBasis: total, acquiredTick: tick },
    });
    await tx.inventoryMovement.create({
      data: {
        playerId,
        commodityId: o.commodityId,
        delta: q,
        quantityAfter: stored + q,
        reason: 'TRADE_BUY',
        refId: tradeId,
      },
    });
  } else {
    await takeFifo(tx, params, playerId, o.commodityId, q, tick, { reason: 'TRADE_SELL', refId: tradeId });
    // Sales always yield black money; the loan shark takes his share (F-ML-10).
    await bookMoney(tx, { playerId, account: 'CASH', amount: total, reason: 'TRADE_SELL', refId: tradeId });
    loanRepayment = (await repayLoanFromRevenue(tx, params, playerId, total)).repay;
  }

  // Market stock, journaled as TRADE (refId, detail); raw for bit-exact floats (TD-023).
  await setMarketChangeContext(tx, {
    cause: 'TRADE',
    refId: tradeId,
    // calendar_demand only while a calendar event raises demand (F-CTY-04), so the price can be
    // recomputed from the journal.
    detail: { q, l_handel: lHandel, spread: s, ...(calendar === 1 ? {} : { calendar_demand: calendar }) },
  });
  await tx.$executeRaw`UPDATE "MarketState" SET "stock" = ${exactFloat(newStock)}, "updatedAt" = now() WHERE "id" = ${row.id}`;

  // F-TRD-05: same arithmetic as domain tradeHeat (H + k · V / 100 000 · h, capped).
  await addHeat(
    tx,
    params,
    world.clock,
    tick,
    playerId,
    o.cityId,
    ((params.heat.trade_heat_per_keur * Number(total)) / 100_000) * good.heat,
  );
  await addProfessionXp(tx, playerId, 'handel', xpGain(params, { field: 'handel', volumeCt: total }));

  return {
    transaction,
    loanRepayment,
    player: await getPlayerProfileById(tx, params, world.clock, playerId),
    inventory: await getInventory(tx, params, playerId),
  };
}
