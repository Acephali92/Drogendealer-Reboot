import type { ClanRole, PrismaClient } from '@prisma/client';
import { tickStartMs, type TickClock } from '../../domain/index.js';
import { notFound } from '../../lib/errors.js';
import type { Pagination } from '../../lib/pagination.js';
import type { TickCache } from '../../lib/tick-cache.js';
import { currentTick } from '../world/world-clock.js';
import { serialize } from '../../lib/serialize.js';

/** Hierarchy from top to bottom (Pate, Consigliere, Capo, Soldat, Mitläufer). */
export const CLAN_ROLE_ORDER: readonly ClanRole[] = [
  'GODFATHER',
  'CONSIGLIERE',
  'CAPO',
  'SOLDIER',
  'ASSOCIATE',
];

/** Clans by name; the whole list is computed at most once per tick (T-804) and paged from there. */
export async function listClans(prisma: PrismaClient, cache: TickCache, page: Pagination) {
  const all = await cache.get('clans:list', await currentTick(prisma), async () => {
    const clans = await prisma.clan.findMany({
      where: { dissolvedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        tag: true,
        description: true,
        createdAt: true,
        _count: { select: { members: true } },
      },
    });
    return clans.map(({ _count, ...c }) => ({ ...c, memberCount: _count.members }));
  });
  return {
    clans: all.slice(page.offset, page.offset + page.limit),
    total: all.length,
    limit: page.limit,
    offset: page.offset,
  };
}

/** Clan details. The treasury (cash/bank, ADR-018) is only visible to members; dissolved clans are gone. */
export async function getClan(
  prisma: PrismaClient,
  clock: TickClock,
  clanId: string,
  viewerPlayerId: string,
) {
  const clan = await prisma.clan.findUnique({
    where: { id: clanId },
    select: {
      id: true,
      name: true,
      tag: true,
      description: true,
      treasuryCash: true,
      treasuryBank: true,
      createdAt: true,
      dissolvedAt: true,
      // An open ballot (election of the godfather or no-confidence vote, T-309); details: /clans/:id/ballot.
      ballots: { where: { status: 'OPEN' }, select: { id: true, kind: true, closesTick: true }, take: 1 },
      members: {
        select: {
          role: true,
          joinedAt: true,
          player: { select: { id: true, name: true, level: true, reputation: true } },
        },
      },
    },
  });
  if (!clan || clan.dissolvedAt) throw notFound('CLAN_NOT_FOUND', 'Clan does not exist');

  const isMember = clan.members.some((m) => m.player.id === viewerPlayerId);
  const members = clan.members
    .map(({ player, role, joinedAt }) => ({
      playerId: player.id,
      name: player.name,
      level: player.level,
      reputation: player.reputation,
      role,
      joinedAt,
    }))
    .sort(
      (a, b) =>
        CLAN_ROLE_ORDER.indexOf(a.role) - CLAN_ROLE_ORDER.indexOf(b.role) ||
        a.joinedAt.getTime() - b.joinedAt.getTime(),
    );

  const { treasuryCash, treasuryBank, dissolvedAt: _dissolved, ballots, ...rest } = clan;
  const open = ballots[0];
  return serialize({
    clan: {
      ...rest,
      ballot: open
        ? {
            id: open.id,
            kind: open.kind,
            closesAt: new Date(tickStartMs(clock, open.closesTick)).toISOString(),
          }
        : null,
      treasury: isMember ? { cash: treasuryCash, bank: treasuryBank } : null,
      memberCount: members.length,
      members,
    },
  });
}

export async function listOwnClanInvites(prisma: PrismaClient, playerId: string) {
  const invites = await prisma.clanInvite.findMany({
    where: { playerId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      createdAt: true,
      clan: { select: { id: true, name: true, tag: true } },
      invitedBy: { select: { id: true, name: true } },
    },
  });
  return { invites };
}
