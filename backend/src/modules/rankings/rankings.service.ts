import { Prisma, type PrismaClient } from '@prisma/client';
import { tickStartMs, type GameParameters } from '../../domain/index.js';
import type { Pagination } from '../../lib/pagination.js';
import type { TickCache } from '../../lib/tick-cache.js';
import { rankedPlayersWithNetWorth } from '../player/networth.js';
import { currentTick, type WorldRuntime } from '../world/world-clock.js';

export const RANKING_TYPES = ['wealth', 'reputation', 'level', 'clans'] as const;
export type RankingType = (typeof RANKING_TYPES)[number];

/** Sort expressions per SQL player ranking. Fixed whitelist – never built from user input. */
const PLAYER_RANKING_VALUE: Record<'reputation' | 'level', Prisma.Sql> = {
  reputation: Prisma.sql`p."reputation"::bigint`,
  level: Prisma.sql`p."level"::bigint`,
};

interface PlayerRank {
  id: string;
  name: string;
  level: number;
  clanTag: string | null;
  value: bigint;
}

interface ClanRank {
  id: string;
  name: string;
  tag: string;
  memberCount: bigint;
  value: bigint;
}

/** Value ↓, name ↑, id ↑ (codepoint order, like the SQL lists' tie-break on equal values). */
function byValueNameId(a: PlayerRank, b: PlayerRank): number {
  if (a.value !== b.value) return a.value > b.value ? -1 : 1;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The whole ordered list of one ranking type at the current state (cached per tick by the caller). */
async function fullRanking(
  prisma: PrismaClient,
  params: GameParameters,
  type: RankingType,
  tick: number,
): Promise<PlayerRank[] | ClanRank[]> {
  if (type === 'wealth') {
    const players = await rankedPlayersWithNetWorth(prisma, params, tick);
    return players
      .map((p) => ({ id: p.id, name: p.name, level: p.level, clanTag: p.clanTag, value: p.netWorth }))
      .sort(byValueNameId);
  }
  if (type === 'clans') {
    return prisma.$queryRaw<ClanRank[]>`
      SELECT c."id", c."name", c."tag",
             COUNT(m."id") AS "memberCount",
             (c."treasuryCash" + c."treasuryBank" + COALESCE(SUM(p."cash" + p."bank"), 0))::bigint AS "value"
      FROM "Clan" c
      LEFT JOIN "ClanMember" m ON m."clanId" = c."id"
      LEFT JOIN "Player" p ON p."id" = m."playerId"
      WHERE c."dissolvedAt" IS NULL
      GROUP BY c."id"
      ORDER BY "value" DESC, c."name" ASC, c."id" ASC`;
  }
  const value = PLAYER_RANKING_VALUE[type];
  const tieBreak = type === 'level' ? Prisma.sql`p."experience" DESC,` : Prisma.empty;
  return prisma.$queryRaw<PlayerRank[]>`
    SELECT p."id", p."name", p."level", c."tag" AS "clanTag", ${value} AS "value"
    FROM "Player" p
    LEFT JOIN "ClanMember" m ON m."playerId" = p."id"
    LEFT JOIN "Clan" c ON c."id" = m."clanId"
    WHERE p."status" <> 'DELETED'
    ORDER BY ${value} DESC, ${tieBreak} p."name" ASC, p."id" ASC`;
}

/**
 * Leaderboards (T-304, TD-034; cached per tick since T-804, TD-035). `value` is always a string (it can
 * exceed JS number precision, and the net worth can be negative). Ties: value descending, then name
 * ascending, then id – stable across pages.
 * - wealth: net worth F-GLB-03 (cash + bank + asset values + goods at base price + clan treasury share −
 *   open loan-shark debt)
 * - level: level, tie-break experience
 * - clans: PLACEHOLDER definition = clan treasury (cash + bank) + summed cash + bank of all members
 * Each list is computed at most once per tick (ADR-026 point 2) and can be up to one tick old;
 * `updatedAt` is the start of that tick. `me` is the requesting player's place in the same list (with
 * `type=clans` the own clan's), or null if not listed (yet).
 * Deleted players (ADR-017) and dissolved clans are not ranked.
 */
export async function getRanking(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  cache: TickCache,
  type: RankingType,
  page: Pagination,
  playerId: string,
) {
  const tick = await currentTick(prisma);
  const list = await cache.get(`rankings:${type}`, tick, () => fullRanking(prisma, params, type, tick));
  const head = {
    type,
    total: list.length,
    limit: page.limit,
    offset: page.offset,
    updatedAt: new Date(tickStartMs(world.clock, tick)).toISOString(),
  };
  const slice = list.slice(page.offset, page.offset + page.limit);

  if (type === 'clans') {
    const clans = list as ClanRank[];
    const own = await prisma.clanMember.findUnique({ where: { playerId }, select: { clanId: true } });
    const mine = own ? clans.findIndex((c) => c.id === own.clanId) : -1;
    return {
      ...head,
      me: mine < 0 ? null : { rank: mine + 1, value: clans[mine]!.value.toString() },
      entries: (slice as ClanRank[]).map((r, i) => ({
        rank: page.offset + i + 1,
        clan: { id: r.id, name: r.name, tag: r.tag, memberCount: Number(r.memberCount) },
        value: r.value.toString(),
      })),
    };
  }

  const players = list as PlayerRank[];
  const mine = players.findIndex((p) => p.id === playerId);
  return {
    ...head,
    me: mine < 0 ? null : { rank: mine + 1, value: players[mine]!.value.toString() },
    entries: (slice as PlayerRank[]).map((r, i) => ({
      rank: page.offset + i + 1,
      player: { id: r.id, name: r.name, level: r.level, clanTag: r.clanTag },
      value: r.value.toString(),
    })),
  };
}
