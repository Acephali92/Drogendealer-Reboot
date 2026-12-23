import { Prisma, type PrismaClient } from '@prisma/client';
import type { GameParameters } from '../../domain/index.js';
import type { Pagination } from '../../lib/pagination.js';
import { rankedPlayersWithNetWorth } from '../player/networth.js';
import { currentTick } from '../world/world-clock.js';

export const RANKING_TYPES = ['wealth', 'reputation', 'level', 'clans'] as const;
export type RankingType = (typeof RANKING_TYPES)[number];

/** Sort expressions per SQL player ranking. Fixed whitelist – never built from user input. */
const PLAYER_RANKING_VALUE: Record<'reputation' | 'level', Prisma.Sql> = {
  reputation: Prisma.sql`p."reputation"::bigint`,
  level: Prisma.sql`p."level"::bigint`,
};

interface PlayerRankRow {
  id: string;
  name: string;
  level: number;
  clanTag: string | null;
  value: bigint;
}

interface ClanRankRow {
  id: string;
  name: string;
  tag: string;
  memberCount: bigint;
  value: bigint;
}

interface MeRow {
  rank: bigint;
  value: bigint;
}

const meView = (row: MeRow | undefined) =>
  row ? { rank: Number(row.rank), value: row.value.toString() } : null;

/**
 * Leaderboards (T-304, TD-034). `value` is always a string (it can exceed JS number precision, and the
 * net worth can be negative). Ties: value descending, then name ascending, then id – stable across pages.
 * - wealth: net worth F-GLB-03 (cash + bank + asset values + goods at base price + clan treasury share −
 *   open loan-shark debt), computed live at the current tick
 * - level: level, tie-break experience
 * - clans: PLACEHOLDER definition = clan treasury (cash + bank) + summed cash + bank of all members
 * `me` is the requesting player's place (with `type=clans` the own clan's), or null if not ranked.
 * `updatedAt` is null: the lists are computed live, not cached.
 * Deleted players (ADR-017) and dissolved clans are not ranked.
 */
export async function getRanking(
  prisma: PrismaClient,
  params: GameParameters,
  type: RankingType,
  page: Pagination,
  playerId: string,
) {
  const head = { type, limit: page.limit, offset: page.offset, updatedAt: null };

  if (type === 'wealth') {
    const players = await rankedPlayersWithNetWorth(prisma, params, await currentTick(prisma));
    players.sort((a, b) =>
      a.netWorth !== b.netWorth
        ? a.netWorth > b.netWorth
          ? -1
          : 1
        : a.name !== b.name
          ? a.name < b.name
            ? -1
            : 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0,
    );
    const mine = players.findIndex((p) => p.id === playerId);
    return {
      ...head,
      total: players.length,
      me: mine < 0 ? null : { rank: mine + 1, value: players[mine]!.netWorth.toString() },
      entries: players.slice(page.offset, page.offset + page.limit).map((p, i) => ({
        rank: page.offset + i + 1,
        player: { id: p.id, name: p.name, level: p.level, clanTag: p.clanTag },
        value: p.netWorth.toString(),
      })),
    };
  }

  if (type === 'clans') {
    const ranked = Prisma.sql`
      SELECT c."id", c."name", c."tag",
             COUNT(m."id") AS "memberCount",
             (c."treasuryCash" + c."treasuryBank" + COALESCE(SUM(p."cash" + p."bank"), 0))::bigint AS "value"
      FROM "Clan" c
      LEFT JOIN "ClanMember" m ON m."clanId" = c."id"
      LEFT JOIN "Player" p ON p."id" = m."playerId"
      WHERE c."dissolvedAt" IS NULL
      GROUP BY c."id"`;
    const [rows, total, me] = await Promise.all([
      prisma.$queryRaw<ClanRankRow[]>`
        ${ranked}
        ORDER BY "value" DESC, c."name" ASC, c."id" ASC
        LIMIT ${page.limit} OFFSET ${page.offset}`,
      prisma.clan.count({ where: { dissolvedAt: null } }),
      prisma.$queryRaw<MeRow[]>`
        SELECT r."rank", r."value" FROM (
          SELECT x."id", x."value",
                 ROW_NUMBER() OVER (ORDER BY x."value" DESC, x."name" ASC, x."id" ASC) AS "rank"
          FROM (${ranked}) x
        ) r
        JOIN "ClanMember" own ON own."clanId" = r."id" AND own."playerId" = ${playerId}`,
    ]);
    return {
      ...head,
      total,
      me: meView(me[0]),
      entries: rows.map((r, i) => ({
        rank: page.offset + i + 1,
        clan: { id: r.id, name: r.name, tag: r.tag, memberCount: Number(r.memberCount) },
        value: r.value.toString(),
      })),
    };
  }

  const value = PLAYER_RANKING_VALUE[type];
  const tieBreak = type === 'level' ? Prisma.sql`p."experience" DESC,` : Prisma.empty;
  const order = Prisma.sql`ORDER BY ${value} DESC, ${tieBreak} p."name" ASC, p."id" ASC`;
  const [rows, total, me] = await Promise.all([
    prisma.$queryRaw<PlayerRankRow[]>`
      SELECT p."id", p."name", p."level", c."tag" AS "clanTag", ${value} AS "value"
      FROM "Player" p
      LEFT JOIN "ClanMember" m ON m."playerId" = p."id"
      LEFT JOIN "Clan" c ON c."id" = m."clanId"
      WHERE p."status" <> 'DELETED'
      ${order}
      LIMIT ${page.limit} OFFSET ${page.offset}`,
    prisma.player.count({ where: { status: { not: 'DELETED' } } }),
    prisma.$queryRaw<MeRow[]>`
      SELECT r."rank", r."value" FROM (
        SELECT p."id", ${value} AS "value", ROW_NUMBER() OVER (${order}) AS "rank"
        FROM "Player" p
        WHERE p."status" <> 'DELETED'
      ) r
      WHERE r."id" = ${playerId}`,
  ]);
  return {
    ...head,
    total,
    me: meView(me[0]),
    entries: rows.map((r, i) => ({
      rank: page.offset + i + 1,
      player: { id: r.id, name: r.name, level: r.level, clanTag: r.clanTag },
      value: r.value.toString(),
    })),
  };
}
