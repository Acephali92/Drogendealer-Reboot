import type { Prisma, PrismaClient } from '@prisma/client';
import { carryCapacity, type GameParameters } from '../../domain/index.js';
import { serialize } from '../../lib/serialize.js';
import { commodityView } from '../catalog/catalog.js';
import { effectiveQuantity, playerLots } from '../trade/lots.js';
import { currentTick } from '../world/world-clock.js';

type Db = Prisma.TransactionClient | PrismaClient;

/** Slug of the player's active vehicle, or null. */
export async function activeVehicleSlug(db: Db, playerId: string): Promise<string | null> {
  const v = await db.vehicle.findFirst({
    where: { playerId, isActive: true },
    select: { vehicleType: { select: { slug: true } } },
  });
  return v?.vehicleType.slug ?? null;
}

/**
 * Carried goods plus cargo space in volume units (T-119, F-TRD-06):
 *   capacity = player.backpack_capacity + capacity of the active vehicle
 *   used     = Σ effective quantity × goods.<id>.volume
 * Goods are stacks per purchase; the quantity shown is the effective one after lazy spoilage
 * (F-TRD-04, T-106). avgBuyPrice = Σ cost basis / Σ stored quantity (rounded down).
 * Usable inside a transaction (trade response).
 */
export async function getInventory(db: Db, params: GameParameters, playerId: string) {
  const [lots, vehicle, tick] = await Promise.all([
    playerLots(db, playerId),
    activeVehicleSlug(db, playerId),
    currentTick(db),
  ]);

  const byGood = new Map<
    string,
    { commodity: { id: string; slug: string }; quantity: number; stored: number; cost: bigint }
  >();
  for (const lot of lots) {
    const entry = byGood.get(lot.slug) ?? {
      commodity: { id: lot.commodityId, slug: lot.slug },
      quantity: 0,
      stored: 0,
      cost: 0n,
    };
    entry.quantity += effectiveQuantity(params, lot, tick);
    entry.stored += lot.quantity;
    entry.cost += lot.costBasis;
    byGood.set(lot.slug, entry);
  }

  const items = [...byGood.values()]
    .filter((g) => g.quantity > 0)
    .map(({ commodity, quantity, stored, cost }) => ({
      commodity: commodityView(params, commodity),
      quantity,
      avgBuyPrice: cost / BigInt(stored),
    }))
    .sort((a, b) => a.commodity.name.localeCompare(b.commodity.name));

  const used = items.reduce((sum, i) => sum + i.quantity * i.commodity.unitVolume, 0);
  return serialize({ items, capacity: carryCapacity(params, vehicle), used });
}
