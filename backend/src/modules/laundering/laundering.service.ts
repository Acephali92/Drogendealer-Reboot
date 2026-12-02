/**
 * Direct money laundering W0 (gambling), W1 (strawman), W3 (shell), W4 (foundation), T-121, ADR-023.
 * Rules: docs/game-design/money-laundering.md F-ML-05/07/08, pure functions in domain/laundering.ts.
 *
 * One wash = one action of the player in one transaction (TD-022/TD-024):
 *   CASH −cashIn and BANK +bankCredit (MoneyTransaction LAUNDERING), a LaunderingEntry and Finanzen XP,
 *   all under one correlationId. Daily caps are summed from LaunderingEntry per (player, tier, game day).
 */
import { randomUUID } from 'node:crypto';
import type { LaunderingTier as DbTier, Prisma, PrismaClient } from '@prisma/client';
import {
  gambling,
  gamblingDailyCap,
  level,
  LAUNDERING_TIERS,
  tickStartMs,
  tierWash,
  uniform,
  xpForLevel,
  xpGain,
  type FixedTier,
  type GameParameters,
  type LaunderingTier,
} from '../../domain/index.js';
import { AppError } from '../../lib/errors.js';
import { exactFloat } from '../../lib/float.js';
import { setJournalContext } from '../journal/context.js';
import { bookMoney } from '../money/ledger.js';
import { currentTick, type WorldRuntime } from '../world/world-clock.js';
import { addProfessionXp, professionXp } from './professions.service.js';

const DB_TIER: Record<LaunderingTier, DbTier> = {
  gambling: 'GAMBLING',
  strawman: 'STRAWMAN',
  shell: 'SHELL',
  foundation: 'FOUNDATION',
};

export const isLaunderingTier = (t: string): t is LaunderingTier =>
  (LAUNDERING_TIERS as readonly string[]).includes(t);

/** Game day of a tick (F-ML-05/07/08 "heute"): ⌊tick / ticks_per_day⌋. */
export const gameDay = (params: GameParameters, tick: number) => Math.floor(tick / params.meta.ticks_per_day);

async function usedToday(
  db: Prisma.TransactionClient | PrismaClient,
  playerId: string,
  tier: LaunderingTier,
  day: number,
) {
  const sum = await db.launderingEntry.aggregate({
    where: { playerId, tier: DB_TIER[tier], day },
    _sum: { cashIn: true },
  });
  return sum._sum.cashIn ?? 0n;
}

function tierCap(params: GameParameters, tier: LaunderingTier, lFin: number): bigint {
  return tier === 'gambling' ? gamblingDailyCap(params, lFin) : params.laundering.tiers[tier].daily_cap;
}

/** GET /laundering: every direct tier with unlock state, rate, limits and today's usage. */
export async function getLaunderingOverview(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
) {
  const [player, xp, tick] = await Promise.all([
    prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { cash: true, bank: true } }),
    professionXp(prisma, playerId, 'finanzen'),
    currentTick(prisma),
  ]);
  const lFin = level(params, xp);
  const day = gameDay(params, tick);
  const tiers = await Promise.all(
    [...LAUNDERING_TIERS]
      .sort((a, b) => params.laundering.tiers[a].tier - params.laundering.tiers[b].tier)
      .map(async (key) => {
        const t = params.laundering.tiers[key];
        const cap = tierCap(params, key, lFin);
        const used = await usedToday(prisma, playerId, key, day);
        const g = key === 'gambling' ? params.laundering.tiers.gambling : null;
        const fixed = key === 'gambling' ? null : params.laundering.tiers[key];
        return {
          key,
          tier: t.tier,
          name: t.name,
          minLevel: t.min_level,
          unlocked: lFin >= t.min_level,
          rate: fixed ? fixed.rate : null,
          rateMin: g ? g.rate_min : null,
          rateMax: g ? g.rate_max : null,
          minAmount: fixed && 'min_amount' in fixed ? fixed.min_amount : 0n,
          dailyCap: cap,
          usedToday: used,
          remainingToday: cap > used ? cap - used : 0n,
        };
      }),
  );
  // Countdown for the UI (Agent 4): the daily caps reset at the start of the next game day.
  const nextDayAt = new Date(tickStartMs(world.clock, (day + 1) * params.meta.ticks_per_day));
  const xpForNextLevel = lFin < params.professions.level_max ? xpForLevel(params, lFin + 1) : null;
  return {
    day,
    nextDayAt,
    cash: player.cash,
    bank: player.bank,
    finanzen: { xp, level: lFin, xpForNextLevel },
    tiers,
  };
}

export interface LaunderResult {
  readonly tier: LaunderingTier;
  readonly requested: bigint;
  readonly accepted: bigint;
  readonly rate: number;
  readonly credit: bigint;
  readonly cash: bigint;
  readonly bank: bigint;
  readonly usedToday: bigint;
  readonly remainingToday: bigint;
  readonly finanzen: {
    readonly xp: number;
    readonly level: number;
    readonly xpGained: number;
    readonly levelUp: boolean;
  };
}

/**
 * POST /laundering: washes `amount` cents of cash through `tier`. Runs inside the caller's transaction
 * (runCommand); sets the journal context itself (actor = the player).
 */
export async function launder(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
  tier: LaunderingTier,
  amount: bigint,
): Promise<LaunderResult> {
  if (amount <= 0n) throw new AppError(400, 'INVALID_AMOUNT', 'amount must be a positive number of cents');
  // Serialise the player's washes (daily cap, gamble number) and read the state under the lock.
  const [player] = await tx.$queryRaw<{ status: string; cash: bigint }[]>`
    SELECT "status", "cash" FROM "Player" WHERE "id" = ${playerId} FOR UPDATE`;
  if (!player) throw new AppError(404, 'PLAYER_NOT_FOUND', 'Player does not exist');
  // Provisional rule until Agent 2 decides (TD-024): direct laundering only while in a city.
  if (player.status !== 'IDLE') {
    throw new AppError(409, 'PLAYER_BUSY', 'Laundering is only possible while not travelling or busy');
  }

  const tick = await currentTick(tx);
  const day = gameDay(params, tick);
  const xpBefore = await professionXp(tx, playerId, 'finanzen');
  const lFin = level(params, xpBefore);
  const t = params.laundering.tiers[tier];
  if (lFin < t.min_level) {
    throw new AppError(403, 'TIER_LOCKED', `${t.name} requires Finanzen level ${t.min_level}`);
  }
  const used = await usedToday(tx, playerId, tier, day);

  let accepted: bigint;
  let rate: number;
  let credit: bigint;
  let roll: number | null = null;
  let gambleNumber: number | null = null;
  if (tier === 'gambling') {
    gambleNumber = (await tx.launderingEntry.count({ where: { playerId, tier: 'GAMBLING' } })) + 1;
    roll = uniform(world.seed, tick, `gamble/${playerId}/${gambleNumber}`, 0);
    ({ accepted, rate, credit } = gambling(params, amount, lFin, used, roll));
  } else {
    const r = tierWash(params, tier as FixedTier, amount, lFin, used);
    if (r.status === 'below_min_amount') {
      throw new AppError(422, 'BELOW_MIN_AMOUNT', `${t.name} needs at least the minimum amount per wash`);
    }
    if (r.status !== 'ok') throw new AppError(403, 'TIER_LOCKED', `${t.name} is not unlocked`);
    ({ accepted, rate, credit } = r);
  }
  if (accepted <= 0n) throw new AppError(422, 'DAILY_CAP_REACHED', `Daily cap of ${t.name} reached`);
  if (accepted > player.cash) throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Not enough cash');

  const xpGained = xpGain(params, { field: 'finanzen', washedCt: accepted });
  await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId } });
  const entryId = randomUUID();
  const cash = await bookMoney(tx, {
    playerId,
    account: 'CASH',
    amount: -accepted,
    reason: 'LAUNDERING',
    refId: entryId,
  });
  const bank = await bookMoney(tx, {
    playerId,
    account: 'BANK',
    amount: credit,
    reason: 'LAUNDERING',
    refId: entryId,
  });
  // Raw insert so that rate and roll are stored bit-exactly (TD-023).
  await tx.$executeRaw`
    INSERT INTO "LaunderingEntry" ("id", "playerId", "tier", "day", "requested", "cashIn", "rate", "roll",
      "gambleNumber", "bankCredit", "finanzenLevel", "usedTodayBefore", "xpGained")
    VALUES (${entryId}, ${playerId}, ${DB_TIER[tier]}::"LaunderingTier", ${day}, ${amount}, ${accepted},
      ${exactFloat(rate)}, ${roll === null ? null : exactFloat(roll)}, ${gambleNumber}, ${credit}, ${lFin},
      ${used}, ${xpGained})`;
  const xpAfter = await addProfessionXp(tx, playerId, 'finanzen', xpGained);
  const levelAfter = level(params, xpAfter);
  const cap = tierCap(params, tier, lFin);
  const usedNow = used + accepted;
  return {
    tier,
    requested: amount,
    accepted,
    rate,
    credit,
    cash,
    bank,
    usedToday: usedNow,
    remainingToday: cap > usedNow ? cap - usedNow : 0n,
    finanzen: { xp: xpAfter, level: levelAfter, xpGained, levelUp: levelAfter > lFin },
  };
}
