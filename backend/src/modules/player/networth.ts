/**
 * Net worth of every ranked player (F-GLB-03, T-304, TD-034), computed live from the stored state.
 *
 * One query per component (players with clan, vehicles, equipment, open loans, stacks), then
 * `assetValue`/`netWorth` from the domain per player. Goods count with their effective quantity at `tick`
 * (lazy spoilage, F-TRD-04) at the base price. Cost O(players + rows) per call; a per-tick cache can come
 * with T-804. Also meant for newbie protection and the wealth band (F-CMB-06).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { assetValue, netWorth, type Assets, type GameParameters } from '../../domain/index.js';
import { effectiveQuantity } from '../trade/lots.js';

type Db = PrismaClient | Prisma.TransactionClient;

export interface RankedPlayer {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly clanTag: string | null;
  readonly netWorth: bigint;
}

interface PlayerRow {
  id: string;
  name: string;
  level: number;
  cash: bigint;
  bank: bigint;
  clanTag: string | null;
  clanTreasury: bigint | null;
  clanMembers: bigint | null;
}

/** All players that are not deleted (ADR-017), each with its net worth at `tick`. */
export async function rankedPlayersWithNetWorth(
  db: Db,
  params: GameParameters,
  tick: number,
): Promise<RankedPlayer[]> {
  const notDeleted = { player: { status: { not: 'DELETED' as const } } };
  const [players, vehicles, equipment, loans, lots] = await Promise.all([
    db.$queryRaw<PlayerRow[]>`
      SELECT p."id", p."name", p."level", p."cash", p."bank", c."tag" AS "clanTag",
             (c."treasuryCash" + c."treasuryBank")::bigint AS "clanTreasury",
             (SELECT COUNT(*) FROM "ClanMember" cm WHERE cm."clanId" = c."id")::bigint AS "clanMembers"
      FROM "Player" p
      LEFT JOIN "ClanMember" m ON m."playerId" = p."id"
      LEFT JOIN "Clan" c ON c."id" = m."clanId" AND c."dissolvedAt" IS NULL
      WHERE p."status" <> 'DELETED'`,
    db.vehicle.findMany({
      where: notDeleted,
      select: { playerId: true, vehicleType: { select: { slug: true } } },
    }),
    db.playerEquipment.findMany({
      where: notDeleted,
      select: { playerId: true, equipmentType: { select: { slug: true, slot: true } } },
    }),
    db.loanSharkLoan.findMany({
      where: { ...notDeleted, closedTick: null },
      select: { playerId: true, outstanding: true },
    }),
    db.inventoryLot.findMany({
      where: notDeleted,
      select: {
        id: true,
        playerId: true,
        commodityId: true,
        quantity: true,
        costBasis: true,
        acquiredTick: true,
        commodity: { select: { slug: true } },
      },
    }),
  ]);

  const assets = new Map<string, { vehicles: string[]; equipment: Assets['equipment'][number][] }>();
  const assetsOf = (id: string) => {
    let a = assets.get(id);
    if (!a) assets.set(id, (a = { vehicles: [], equipment: [] }));
    return a;
  };
  for (const v of vehicles) assetsOf(v.playerId).vehicles.push(v.vehicleType.slug);
  for (const e of equipment) {
    assetsOf(e.playerId).equipment.push({ slot: e.equipmentType.slot, key: e.equipmentType.slug });
  }
  const loanRest = new Map<string, bigint>();
  for (const l of loans) loanRest.set(l.playerId, (loanRest.get(l.playerId) ?? 0n) + l.outstanding);
  const goods = new Map<string, Record<string, number>>();
  for (const { commodity, playerId, ...lot } of lots) {
    const q = effectiveQuantity(params, { ...lot, slug: commodity.slug }, tick);
    if (q <= 0) continue;
    const g = goods.get(playerId) ?? {};
    g[commodity.slug] = (g[commodity.slug] ?? 0) + q;
    goods.set(playerId, g);
  }

  return players.map((p) => ({
    id: p.id,
    name: p.name,
    level: p.level,
    clanTag: p.clanTag,
    netWorth: netWorth(params, {
      cash: p.cash,
      bank: p.bank,
      assetsCt: assetValue(params, assets.get(p.id) ?? { vehicles: [], equipment: [] }),
      goods: goods.get(p.id) ?? {},
      clanTreasury: p.clanTreasury ?? 0n,
      clanMembers: Number(p.clanMembers ?? 1n),
      loanRest: loanRest.get(p.id) ?? 0n,
    }),
  }));
}
