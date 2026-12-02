/**
 * Building blocks for random events with journal (G-4) and police controls (F-TRV-06, ADR-023), T-121.
 * Called by later tasks: travel (T-202) resolves a control with resolvePoliceControl; the tick job uses
 * recordGameEvent and addHeat for "Papers" (F-ML-09). Every random decision is stored with its
 * probability p and draw U (GameEvent, CHECK occurred = U < p).
 */
import { randomUUID } from 'node:crypto';
import type { GameEventType, Prisma } from '@prisma/client';
import { bust, type GameParameters } from '../../domain/index.js';
import { AppError } from '../../lib/errors.js';
import { exactFloat } from '../../lib/float.js';
import { bookMoney } from '../money/ledger.js';

type Detail = Record<string, string | number | boolean | null | Record<string, number>>;

/** Records one random decision (needs the journal context of the transaction). Returns the event id. */
export async function recordGameEvent(
  tx: Prisma.TransactionClient,
  e: {
    type: GameEventType;
    playerId?: string | null;
    cityId?: string | null;
    probability: number;
    roll: number;
    detail?: Detail;
  },
): Promise<{ id: string; occurred: boolean }> {
  const id = randomUUID();
  const occurred = e.roll < e.probability;
  // Raw insert so that p and U are stored bit-exactly (TD-023).
  await tx.$executeRaw`
    INSERT INTO "GameEvent" ("id", "type", "playerId", "cityId", "probability", "roll", "occurred", "detail")
    VALUES (${id}, ${e.type}::"GameEventType", ${e.playerId ?? null}, ${e.cityId ?? null},
      ${exactFloat(e.probability)}, ${exactFloat(e.roll)}, ${occurred},
      ${e.detail === undefined ? null : JSON.stringify(e.detail)}::jsonb)`;
  return { id, occurred };
}

/** Heat of a player in a city += delta, capped at heat.max; read and written bit-exactly (TD-023). */
export async function addHeat(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  playerId: string,
  cityId: string,
  delta: number,
): Promise<number> {
  const [row] = await tx.$queryRaw<{ heat: number }[]>`
    SELECT "heat" FROM "PlayerCityHeat" WHERE "playerId" = ${playerId} AND "cityId" = ${cityId} FOR UPDATE`;
  const heat = Math.min(params.heat.max, (row?.heat ?? 0) + delta);
  await tx.$executeRaw`
    INSERT INTO "PlayerCityHeat" ("playerId", "cityId", "heat", "updatedAt")
    VALUES (${playerId}, ${cityId}, ${exactFloat(heat)}, now())
    ON CONFLICT ("playerId", "cityId") DO UPDATE SET "heat" = EXCLUDED."heat", "updatedAt" = now()`;
  return heat;
}

/** Carried goods per commodity (all inventory lots; warehouses do not exist yet). */
async function carriedGoods(tx: Prisma.TransactionClient, playerId: string) {
  const lots = await tx.inventoryLot.findMany({
    where: { playerId },
    select: { commodityId: true, quantity: true, commodity: { select: { slug: true } } },
  });
  const perGood = new Map<string, { slug: string; quantity: number }>();
  for (const l of lots) {
    const cur = perGood.get(l.commodityId) ?? { slug: l.commodity.slug, quantity: 0 };
    cur.quantity += l.quantity;
    perGood.set(l.commodityId, cur);
  }
  return perGood;
}

/**
 * F-TRV-06: confiscates all carried cash and goods (no fine, no debt), Heat += travel.heat_on_bust in
 * `heatCityId`. Bank account, warehouses and the vehicle are not affected. Journal: CONFISCATION in the
 * money and inventory journals with refId = the control event.
 */
export async function confiscateCarried(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  playerId: string,
  opts: { heatCityId: string; refId: string },
): Promise<{ cash: bigint; goods: Record<string, number> }> {
  const player = await tx.player.findUniqueOrThrow({ where: { id: playerId }, select: { cash: true } });
  await bookMoney(tx, {
    playerId,
    account: 'CASH',
    amount: -player.cash,
    reason: 'CONFISCATION',
    refId: opts.refId,
  });
  const goods: Record<string, number> = {};
  for (const [commodityId, g] of await carriedGoods(tx, playerId)) {
    if (g.quantity > 0) {
      await tx.inventoryMovement.create({
        data: {
          playerId,
          commodityId,
          delta: -g.quantity,
          quantityAfter: 0,
          reason: 'CONFISCATION',
          refId: opts.refId,
        },
      });
      goods[g.slug] = g.quantity;
    }
  }
  await tx.inventoryLot.deleteMany({ where: { playerId } });
  await addHeat(tx, params, playerId, opts.heatCityId, params.travel.heat_on_bust);
  return { cash: player.cash, goods };
}

export interface PoliceControlInput {
  readonly playerId: string;
  /** Destination city: heat goes there (F-TRV-06). */
  readonly cityId: string;
  /** p_seg and the segment draw U from departure (F-TRV-04, T-202). */
  readonly probability: number;
  readonly roll: number;
  /** Mean police strength of start and destination. */
  readonly policeAvg: number;
  readonly lSchmuggel: number;
  readonly decision: 'BRIBE' | 'COOPERATE';
  /** Draw for the bribe attempt; its RNG key is defined by the travel rules (T-202). */
  readonly bribeRoll?: number;
  readonly detail?: Detail;
}

/**
 * Resolves a police control (needs the journal context). Without a hit (U ≥ p) only the draw is
 * journaled. Bribe: pays ⌈r · V · (1 + π̄)⌉ from carried cash; on success the player keeps goods and the
 * rest, otherwise everything carried is confiscated. Cooperate: everything carried is confiscated.
 */
export async function resolvePoliceControl(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  input: PoliceControlInput,
) {
  const { playerId } = input;
  const player = await tx.player.findUniqueOrThrow({ where: { id: playerId }, select: { cash: true } });
  const goods = await carriedGoods(tx, playerId);
  const cargo = Object.fromEntries([...goods.values()].map((g) => [g.slug, g.quantity]));
  const b = bust(params, cargo, input.policeAvg, input.lSchmuggel, player.cash);
  const controlled = input.roll < input.probability;
  if (controlled && input.decision === 'BRIBE') {
    if (!b.bribePossible)
      throw new AppError(409, 'BRIBE_NOT_POSSIBLE', 'Not enough carried cash for the bribe');
    if (input.bribeRoll === undefined || !(input.bribeRoll >= 0 && input.bribeRoll < 1)) {
      throw new RangeError('bribeRoll in [0, 1) required for a bribe');
    }
  }
  const bribed = controlled && input.decision === 'BRIBE';
  const bribeSucceeded = bribed && (input.bribeRoll as number) < b.bribeChance;
  const event = await recordGameEvent(tx, {
    type: 'POLICE_CONTROL',
    playerId,
    cityId: input.cityId,
    probability: input.probability,
    roll: input.roll,
    detail: {
      ...input.detail,
      decision: controlled ? input.decision : null,
      cargoBaseValue: b.cargoBaseValue.toString(),
      bribeCost: b.bribeCost.toString(),
      bribeChance: b.bribeChance,
      bribeRoll: bribed ? (input.bribeRoll as number) : null,
      bribeSucceeded: bribed ? bribeSucceeded : null,
    },
  });
  if (!controlled) return { controlled: false as const, eventId: event.id };
  let bribePaid = 0n;
  if (bribed) {
    bribePaid = b.bribeCost;
    await bookMoney(tx, {
      playerId,
      account: 'CASH',
      amount: -b.bribeCost,
      reason: 'BRIBE',
      refId: event.id,
    });
    if (bribeSucceeded) {
      return { controlled: true as const, eventId: event.id, bribePaid, confiscated: null };
    }
  }
  const confiscated = await confiscateCarried(tx, params, playerId, {
    heatCityId: input.cityId,
    refId: event.id,
  });
  return { controlled: true as const, eventId: event.id, bribePaid, confiscated };
}
