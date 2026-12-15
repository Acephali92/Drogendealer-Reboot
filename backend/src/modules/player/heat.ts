/**
 * Heat per player and city (trade.md §2, cities.md F-CTY-01; T-133, TD-032).
 *
 * Stored: `heat` is valid after tick `heatTick`. Decay is lazy (no tick step): a read at tick T decays
 * the stored value over (heatTick, T] with π_eff of each tick's Berlin date (heatAt, F-CTY-01 with
 * F-CTY-04). Writers (addHeat) decay first, then add, cap at heat.max and store the new value with
 * heatTick = T – the same order as the simulation. Reads never write.
 *
 * Every access is raw, so heat stays bit-exact (Prisma 6 rounds floats on model reads, TD-023).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { heatAt, type GameParameters, type TickClock } from '../../domain/index.js';
import { exactFloat } from '../../lib/float.js';

type Db = PrismaClient | Prisma.TransactionClient;

interface HeatRow {
  heat: number;
  heatTick: number;
  slug: string;
}

/**
 * The stored value decayed to `tick`. A tick before heatTick (lazy travel resolution runs at an earlier
 * context tick) reads the stored value: decay never runs backwards.
 */
function decayed(params: GameParameters, clock: TickClock, row: HeatRow, tick: number): number {
  return heatAt(params, clock, row.slug, row.heat, row.heatTick, Math.max(tick, row.heatTick));
}

/** Heat of a player in a city at `tick` (0 without a row). */
export async function heatOf(
  db: Db,
  params: GameParameters,
  clock: TickClock,
  playerId: string,
  cityId: string,
  tick: number,
): Promise<number> {
  const [row] = await db.$queryRaw<HeatRow[]>`
    SELECT h."heat", h."heatTick", c."slug"
    FROM "PlayerCityHeat" h JOIN "City" c ON c."id" = h."cityId"
    WHERE h."playerId" = ${playerId} AND h."cityId" = ${cityId}`;
  return row ? decayed(params, clock, row, tick) : 0;
}

/** Heat of a player in a city: decayed to `tick`, += delta, capped at heat.max (row locked). */
export async function addHeat(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  clock: TickClock,
  tick: number,
  playerId: string,
  cityId: string,
  delta: number,
): Promise<number> {
  const [row] = await tx.$queryRaw<HeatRow[]>`
    SELECT h."heat", h."heatTick", c."slug"
    FROM "PlayerCityHeat" h JOIN "City" c ON c."id" = h."cityId"
    WHERE h."playerId" = ${playerId} AND h."cityId" = ${cityId}
    FOR UPDATE OF h`;
  const at = row ? Math.max(tick, row.heatTick) : tick;
  const heat = Math.min(params.heat.max, (row ? decayed(params, clock, row, at) : 0) + delta);
  await tx.$executeRaw`
    INSERT INTO "PlayerCityHeat" ("playerId", "cityId", "heat", "heatTick", "updatedAt")
    VALUES (${playerId}, ${cityId}, ${exactFloat(heat)}, ${at}, now())
    ON CONFLICT ("playerId", "cityId")
    DO UPDATE SET "heat" = EXCLUDED."heat", "heatTick" = EXCLUDED."heatTick", "updatedAt" = now()`;
  return heat;
}
