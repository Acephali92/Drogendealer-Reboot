/**
 * Inventory stacks with lazy spoilage (trade.md F-TRD-04), T-106.
 *
 * A stack is (Q0 = quantity, t0 = acquiredTick). Its current quantity is ⌊Q0 · (1 − r)^(t − t0)⌋ and is
 * only computed when read – no update per tick. A stack is materialised only when it is touched
 * (sale, confiscation): the loss is booked as InventoryMovement SPOILAGE, and a partly sold stack goes
 * on as a new stack (rest, now) with its cost basis reduced proportionally (TD-025, to be confirmed by
 * Agent 2). Untouched stacks stay unchanged, so Σ movements = Σ stored quantities (I-1) always holds.
 * Sales take from the oldest stacks first (FIFO).
 */
import type { InventoryMovementReason, Prisma, PrismaClient } from '@prisma/client';
import { spoiledQuantity, type GameParameters } from '../../domain/index.js';

type Db = Prisma.TransactionClient | PrismaClient;

export interface Lot {
  readonly id: string;
  readonly commodityId: string;
  readonly slug: string;
  readonly quantity: number;
  readonly costBasis: bigint;
  readonly acquiredTick: number;
}

/** Stacks of a player (optionally of one good), oldest first. */
export async function playerLots(db: Db, playerId: string, commodityId?: string): Promise<Lot[]> {
  const rows = await db.inventoryLot.findMany({
    where: { playerId, ...(commodityId === undefined ? {} : { commodityId }) },
    select: {
      id: true,
      commodityId: true,
      quantity: true,
      costBasis: true,
      acquiredTick: true,
      commodity: { select: { slug: true } },
    },
    orderBy: [{ acquiredTick: 'asc' }, { acquiredAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(({ commodity, ...l }) => ({ ...l, slug: commodity.slug }));
}

/** Current quantity of a stack at `tick` (F-TRD-04). */
export function effectiveQuantity(params: GameParameters, lot: Lot, tick: number): number {
  return spoiledQuantity(params, lot.quantity, lot.slug, Math.max(0, tick - lot.acquiredTick));
}

export const effectiveTotal = (params: GameParameters, lots: readonly Lot[], tick: number) =>
  lots.reduce((sum, l) => sum + effectiveQuantity(params, l, tick), 0);

/**
 * Takes `quantity` units of one good FIFO (needs the journal context). Spoilage of the touched stacks
 * is booked first, then one movement with `reason` and `refId`. Returns the cost basis removed.
 * The caller has checked that enough is effectively available.
 */
export async function takeFifo(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  playerId: string,
  commodityId: string,
  quantity: number,
  tick: number,
  movement: { reason: InventoryMovementReason; refId: string },
): Promise<{ costRemoved: bigint }> {
  const lots = await playerLots(tx, playerId, commodityId);
  let stored = lots.reduce((sum, l) => sum + l.quantity, 0);
  let remaining = quantity;
  let costRemoved = 0n;
  for (const lot of lots) {
    if (remaining === 0) break;
    const eff = effectiveQuantity(params, lot, tick);
    if (eff < lot.quantity) {
      stored -= lot.quantity - eff;
      await tx.inventoryMovement.create({
        data: {
          playerId,
          commodityId,
          delta: eff - lot.quantity,
          quantityAfter: stored,
          reason: 'SPOILAGE',
          refId: lot.id,
        },
      });
    }
    const take = Math.min(eff, remaining);
    const rest = eff - take;
    const restCost = rest === 0 ? 0n : (lot.costBasis * BigInt(rest)) / BigInt(lot.quantity);
    costRemoved += lot.costBasis - restCost;
    if (rest === 0) {
      await tx.inventoryLot.delete({ where: { id: lot.id } });
    } else {
      await tx.inventoryLot.update({
        where: { id: lot.id },
        data: { quantity: rest, costBasis: restCost, acquiredTick: tick },
      });
    }
    remaining -= take;
  }
  if (remaining > 0) throw new RangeError(`takeFifo: ${remaining} units missing`);
  if (quantity > 0) {
    await tx.inventoryMovement.create({
      data: {
        playerId,
        commodityId,
        delta: -quantity,
        quantityAfter: stored - quantity,
        reason: movement.reason,
        refId: movement.refId,
      },
    });
  }
  return { costRemoved };
}

/**
 * Removes every stack of the player (confiscation, F-TRV-06; needs the journal context): per good the
 * effective quantity is taken FIFO (spoilage booked first); stacks that spoiled completely are booked
 * out as SPOILAGE. Returns the removed effective quantities per good slug.
 */
export async function removeAllLots(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  playerId: string,
  tick: number,
  movement: { reason: InventoryMovementReason; refId: string },
): Promise<Record<string, number>> {
  const lots = await playerLots(tx, playerId);
  const byGood = new Map<string, Lot[]>();
  for (const l of lots) byGood.set(l.commodityId, [...(byGood.get(l.commodityId) ?? []), l]);
  const removed: Record<string, number> = {};
  for (const [commodityId, goodLots] of byGood) {
    const total = effectiveTotal(params, goodLots, tick);
    await takeFifo(tx, params, playerId, commodityId, total, tick, movement);
    // Left over are only stacks that spoiled completely (effective 0): book them out as well.
    let stored = (await playerLots(tx, playerId, commodityId)).reduce((sum, l) => sum + l.quantity, 0);
    for (const lot of await playerLots(tx, playerId, commodityId)) {
      stored -= lot.quantity;
      await tx.inventoryMovement.create({
        data: {
          playerId,
          commodityId,
          delta: -lot.quantity,
          quantityAfter: stored,
          reason: 'SPOILAGE',
          refId: lot.id,
        },
      });
      await tx.inventoryLot.delete({ where: { id: lot.id } });
    }
    if (total > 0) removed[goodLots[0]!.slug] = total;
  }
  return removed;
}
