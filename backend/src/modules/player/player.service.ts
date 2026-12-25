import type { Prisma, PrismaClient } from '@prisma/client';
import type { GameParameters, TickClock } from '../../domain/index.js';
import { AppError, notFound } from '../../lib/errors.js';
import type { Pagination } from '../../lib/pagination.js';
import type { TickCache } from '../../lib/tick-cache.js';
import { serialize } from '../../lib/serialize.js';
import { citySummaryView } from '../catalog/catalog.js';
import { bookMoney } from '../money/ledger.js';
import { currentTick } from '../world/world-clock.js';
import { heatOf } from './heat.js';

/** A player counts as online if they made an authenticated request within this window. */
export const ONLINE_WINDOW_MS = 5 * 60_000;

/**
 * XP needed for the next level.
 * PLACEHOLDER: returns null until the progression rules (Agent 5) are implemented.
 */
export function experienceForNextLevel(_level: number): number | null {
  return null;
}

/**
 * Creates the player of a new account with values from parameters.toml [player] and books the
 * start capital in the money journal (START_CAPITAL), so that projection = Σ journal from the
 * first moment on (ADR-010, ADR-023: cash = black money, bank = laundered money).
 * The caller sets the journal context of the transaction first (setJournalContext, TD-022).
 */
export async function createPlayerForUser(
  tx: Prisma.TransactionClient,
  userId: string,
  name: string,
  params: GameParameters,
) {
  const player = await tx.player.create({
    data: { userId, name, health: params.player.hp_max, maxHealth: params.player.hp_max },
    select: { id: true },
  });
  await bookMoney(tx, {
    playerId: player.id,
    account: 'CASH',
    amount: params.player.start_cash_black,
    reason: 'START_CAPITAL',
  });
  await bookMoney(tx, {
    playerId: player.id,
    account: 'BANK',
    amount: params.player.start_cash_white,
    reason: 'START_CAPITAL',
  });
  return player;
}

/**
 * POST /players/me/start-city (T-125, user decision 2026-12-11): a new player chooses one of the earth
 * cities ([city.*]) once. Space locations are not start cities. Only while the player has never been
 * placed: IDLE, no current city and no trip so far. Inside the caller's transaction (runCommand).
 */
export async function setStartCity(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  clock: TickClock,
  playerId: string,
  citySlug: string,
) {
  const [player] = await tx.$queryRaw<{ status: string; currentCityId: string | null }[]>`
    SELECT "status", "currentCityId" FROM "Player" WHERE "id" = ${playerId} FOR UPDATE`;
  if (!player || player.status === 'DELETED') throw notFound('PLAYER_NOT_FOUND', 'Player does not exist');
  const city = await tx.city.findUnique({ where: { slug: citySlug }, select: { id: true } });
  if (!city) throw notFound('CITY_NOT_FOUND', 'City does not exist');
  if (!Object.hasOwn(params.city, citySlug)) {
    throw new AppError(400, 'INVALID_START_CITY', 'Only cities on earth can be chosen as start city');
  }
  const placedBefore =
    player.status !== 'IDLE' ||
    player.currentCityId !== null ||
    (await tx.travel.count({ where: { playerId } })) > 0;
  if (placedBefore)
    throw new AppError(409, 'START_CITY_ALREADY_SET', 'The start city has already been chosen');
  await tx.player.update({ where: { id: playerId }, data: { currentCityId: city.id } });
  return { player: await getPlayerProfileById(tx, params, clock, playerId) };
}

export function getPlayerProfileByUserId(
  prisma: PrismaClient,
  params: GameParameters,
  clock: TickClock,
  userId: string,
) {
  return playerProfile(prisma, params, clock, { userId });
}

/** Profile by player id; also usable inside a transaction (e.g. the response of a trade). */
export function getPlayerProfileById(
  db: PrismaClient | Prisma.TransactionClient,
  params: GameParameters,
  clock: TickClock,
  playerId: string,
) {
  return playerProfile(db, params, clock, { id: playerId });
}

async function playerProfile(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: GameParameters,
  clock: TickClock,
  where: { userId: string } | { id: string },
) {
  const player = await prisma.player.findUnique({
    where,
    select: {
      id: true,
      name: true,
      cash: true,
      bank: true,
      health: true,
      maxHealth: true,
      level: true,
      experience: true,
      reputation: true,
      status: true,
      statusUntil: true,
      createdAt: true,
      currentCityId: true,
      currentCity: { select: { id: true, slug: true } },
      clanMembership: {
        select: { role: true, clan: { select: { id: true, name: true, tag: true } } },
      },
    },
  });
  if (!player) throw notFound('PLAYER_NOT_FOUND', 'No player exists for this account');

  const { clanMembership, currentCity, currentCityId, ...rest } = player;
  // Heat in the current city at the current tick (trade.md §2: per player and city; decays, T-133).
  const heat = currentCityId
    ? await heatOf(prisma, params, clock, player.id, currentCityId, await currentTick(prisma))
    : 0;
  return serialize({
    ...rest,
    heat,
    currentCity: currentCity ? citySummaryView(params, currentCity) : null,
    experienceForNextLevel: experienceForNextLevel(player.level),
    clanId: clanMembership?.clan.id ?? null,
    clan: clanMembership ? { ...clanMembership.clan, role: clanMembership.role } : null,
  });
}

export async function listMoneyTransactions(prisma: PrismaClient, playerId: string, page: Pagination) {
  const [items, total] = await prisma.$transaction([
    prisma.moneyTransaction.findMany({
      where: { playerId },
      // seq breaks ties within one transaction (same createdAt, TD-022).
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
      skip: page.offset,
      take: page.limit,
      select: {
        id: true,
        account: true,
        amount: true,
        balanceAfter: true,
        reason: true,
        refId: true,
        createdAt: true,
      },
    }),
    prisma.moneyTransaction.count({ where: { playerId } }),
  ]);
  return serialize({ items, total, limit: page.limit, offset: page.offset });
}

/**
 * Players active within ONLINE_WINDOW_MS, by name. The whole list is computed at most once per tick
 * (T-804, ADR-026 point 2) and paged from there; `count` is the size of the whole list.
 */
export async function listOnlinePlayers(prisma: PrismaClient, cache: TickCache, page: Pagination) {
  const all = await cache.get('players:online', await currentTick(prisma), async () => {
    const players = await prisma.player.findMany({
      where: { lastSeenAt: { gte: new Date(Date.now() - ONLINE_WINDOW_MS) }, status: { not: 'DELETED' } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        level: true,
        clanMembership: { select: { clan: { select: { tag: true } } } },
      },
    });
    return players.map(({ clanMembership, ...p }) => ({ ...p, clanTag: clanMembership?.clan.tag ?? null }));
  });
  return {
    count: all.length,
    limit: page.limit,
    offset: page.offset,
    players: all.slice(page.offset, page.offset + page.limit),
  };
}
