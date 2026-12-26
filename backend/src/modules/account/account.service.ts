import type { Prisma, PrismaClient } from '@prisma/client';
import { sha256Hex, type GameParameters } from '../../domain/index.js';
import { AppError, notFound } from '../../lib/errors.js';
import { verifyPassword } from '../../lib/password.js';
import { serialize } from '../../lib/serialize.js';
import { setJournalContext } from '../journal/context.js';
import { lockTickShared } from '../world/tick-lock.js';
import { currentTick } from '../world/world-clock.js';
import { forfeitOpenLoan } from '../laundering/loan-shark.service.js';
import { bookMoney } from '../money/ledger.js';
import { leaveOnDeletion } from '../clans/election.service.js';
import { cancelTravelOnDeletion } from '../travel/travel.service.js';

const slug = { select: { slug: true } } as const;

/**
 * GDPR-style export (Art. 15/20): everything stored about the account, as JSON.
 * Secrets (password hash, refresh token hashes) are deliberately excluded.
 * Catalog entries are exported by technical key; display names live in parameters.toml.
 */
export async function exportAccountData(prisma: PrismaClient, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      username: true,
      role: true,
      createdAt: true,
      updatedAt: true,
      lastLoginAt: true,
      ageConfirmedAt: true,
      refreshTokens: {
        select: {
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          ip: true,
          userAgent: true,
          // Pseudonymous fingerprints are personal data as well (ADR-015 no. 4, T-605).
          ipHash: true,
          userAgentHash: true,
        },
        orderBy: { createdAt: 'asc' },
      },
      player: {
        include: {
          currentCity: slug,
          heat: { include: { city: slug } },
          inventoryLots: { include: { commodity: slug }, orderBy: { acquiredAt: 'asc' } },
          inventoryMovements: { include: { commodity: slug }, orderBy: { seq: 'asc' } },
          tradeTransactions: { orderBy: { seq: 'asc' } },
          moneyTransactions: { orderBy: { seq: 'asc' } },
          vehicles: { include: { vehicleType: slug } },
          travels: { orderBy: { departedAt: 'asc' } },
          equipment: { include: { equipmentType: { select: { slug: true, slot: true } } } },
          attacks: { orderBy: { createdAt: 'asc' } },
          defenses: { orderBy: { createdAt: 'asc' } },
          clanMembership: { include: { clan: { select: { id: true, name: true, tag: true } } } },
          clanInvites: { orderBy: { createdAt: 'asc' } },
          sentClanInvites: { orderBy: { createdAt: 'asc' } },
          clanTreasuryTxs: { orderBy: { seq: 'asc' } },
          // T-309: own membership history and votes (who voted for whom is personal data of the voter).
          clanMembershipEvents: { orderBy: { seq: 'asc' } },
          clanVotesCast: { orderBy: { seq: 'asc' } },
          professions: { orderBy: { field: 'asc' } },
          launderingEntries: { orderBy: { seq: 'asc' } },
          loanSharkLoans: { orderBy: { createdAt: 'asc' } },
          gameEvents: { orderBy: { seq: 'asc' } },
          sentMessages: { orderBy: { createdAt: 'asc' } },
          receivedMessages: { orderBy: { createdAt: 'asc' } },
          notifications: { orderBy: { createdAt: 'asc' } },
        },
      },
    },
  });
  if (!user) throw notFound('ACCOUNT_NOT_FOUND', 'Account does not exist');

  const { refreshTokens, player, ...account } = user;
  // The control plan of a running trip stays secret until the control is reached (F-TRV-04, TD-026):
  // otherwise an export would tell the player in advance whether the police will stop them.
  const tick = await currentTick(prisma);
  const playerView = player && {
    ...player,
    travels: player.travels.map((t) =>
      t.status === 'IN_PROGRESS' && (t.controlTick === null || t.controlTick > tick)
        ? { ...t, controlSegment: null, controlTick: null }
        : t,
    ),
  };
  return serialize({
    exportedAt: new Date(),
    // 3: journal rows carry seq, tick, correlationId, actorType, actorPlayerId (TD-022).
    // 4: professions, launderingEntries, loanSharkLoans, gameEvents (T-121).
    // 5: travels with mode, ticks, cost, control plan and outcome (T-202).
    // 6: heat rows carry heatTick (stored heat is valid after this tick, T-133).
    // 7: sessions carry ipHash and userAgentHash (T-605).
    // 8: clanMembershipEvents and clanVotesCast (T-309).
    formatVersion: 8,
    account,
    sessions: refreshTokens,
    player: playerView,
  });
}

/** Display name of a deleted player: stable, not reversible, no personal data (ADR-017). */
export function pseudonymFor(playerId: string): string {
  return `Gelöschter Spieler #${sha256Hex(`deleted-player:${playerId}`).slice(0, 10)}`;
}

/** Placeholder for the content of messages sent by a deleted player. */
export const DELETED_MESSAGE_TEXT = '[gelöscht]';

/**
 * Deletes an account per ADR-017 (`account.deletion_policy = "forfeit"`, game design README §7.1):
 * - personal data goes: user (email, username, password hash, age confirmation), sessions incl.
 *   IP/user agent, notifications, received messages and invites, content of sent messages;
 * - the player stays as a pseudonymised actor (status DELETED) so that money, trade, inventory,
 *   travel and combat journals remain complete and consistent (ADR-010);
 * - money, goods, vehicles and equipment are forfeited; money and goods are booked out through
 *   their journals (reason ACCOUNT_DELETION), so Σ journal = projection still holds;
 * - a clan left without members is dissolved and its treasury forfeited (DISSOLUTION).
 * Requires the current password.
 */
export async function deleteAccount(
  prisma: PrismaClient,
  params: GameParameters,
  userId: string,
  password: string,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true, player: { select: { id: true } } },
  });
  if (!user) throw notFound('ACCOUNT_NOT_FOUND', 'Account does not exist');
  if (!(await verifyPassword(user.passwordHash, password))) {
    // 403, not 401: the access token is valid, only the confirmation failed.
    throw new AppError(403, 'INVALID_PASSWORD', 'Password confirmation failed');
  }

  await prisma.$transaction(async (tx) => {
    // Changes player, journals and trips: tick lock first, like every player action (T-134).
    await lockTickShared(tx);
    if (user.player) {
      // One action, initiated by the player: all journal rows share one correlationId (TD-022).
      const tick = await currentTick(tx);
      await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId: user.player.id } });
      await forfeitPlayer(tx, params, user.player.id, tick);
    }
    await tx.user.delete({ where: { id: userId } }); // sessions cascade; Player.userId is already null
  });
}

async function forfeitPlayer(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  playerId: string,
  tick: number,
) {
  const player = await tx.player.findUniqueOrThrow({
    where: { id: playerId },
    select: {
      cash: true,
      bank: true,
      inventoryLots: { select: { commodityId: true, quantity: true } },
      clanMembership: { select: { clanId: true } },
    },
  });

  // Money: book the balances out, the journal stays complete.
  await bookMoney(tx, { playerId, account: 'CASH', amount: -player.cash, reason: 'ACCOUNT_DELETION' });
  await bookMoney(tx, { playerId, account: 'BANK', amount: -player.bank, reason: 'ACCOUNT_DELETION' });

  // Goods: one outgoing movement per good, then the lots go (goods do not return to markets).
  const perGood = new Map<string, number>();
  for (const lot of player.inventoryLots) {
    perGood.set(lot.commodityId, (perGood.get(lot.commodityId) ?? 0) + lot.quantity);
  }
  for (const [commodityId, quantity] of perGood) {
    if (quantity > 0) {
      await tx.inventoryMovement.create({
        data: { playerId, commodityId, delta: -quantity, quantityAfter: 0, reason: 'ACCOUNT_DELETION' },
      });
    }
  }
  await tx.inventoryLot.deleteMany({ where: { playerId } });

  // Assets and personal/social data without journal.
  await tx.vehicle.deleteMany({ where: { playerId } });
  await tx.playerEquipment.deleteMany({ where: { playerId } });
  await tx.playerCityHeat.deleteMany({ where: { playerId } });
  await tx.playerProfession.deleteMany({ where: { playerId } });
  await tx.commandLog.deleteMany({ where: { playerId } });
  // Loan shark: the rest of an open loan is forfeited (F-ML-10, ADR-017); the loan stays for the journal.
  await forfeitOpenLoan(tx, playerId);
  // A trip in progress is cancelled; an open police control lapses (T-202).
  await cancelTravelOnDeletion(tx, playerId);
  await tx.notification.deleteMany({ where: { playerId } });
  await tx.message.deleteMany({ where: { recipientId: playerId } });
  await tx.message.updateMany({
    where: { senderId: playerId },
    data: { subject: null, body: DELETED_MESSAGE_TEXT },
  });
  await tx.clanInvite.deleteMany({ where: { playerId } });

  // Clan: leave (membership journal); an empty clan is dissolved and its treasury forfeited, a clan
  // without its godfather elects a new one (F-CLN-08, T-309).
  const clanId = player.clanMembership?.clanId;
  if (clanId) await leaveOnDeletion(tx, params, clanId, playerId, tick, (id) => dissolveClan(tx, id));

  await tx.player.update({
    where: { id: playerId },
    data: {
      name: pseudonymFor(playerId),
      status: 'DELETED',
      deletedAt: new Date(),
      // Separate from the login in the same update: CHECK DELETED ⇔ userId IS NULL (G-10a).
      userId: null,
      currentCityId: null,
      lastSeenAt: null,
      statusUntil: null,
    },
  });
}

async function dissolveClan(tx: Prisma.TransactionClient, clanId: string) {
  const clan = await tx.clan.findUniqueOrThrow({
    where: { id: clanId },
    select: { treasuryCash: true, treasuryBank: true },
  });
  for (const [account, balance] of [
    ['CASH', clan.treasuryCash],
    ['BANK', clan.treasuryBank],
  ] as const) {
    if (balance !== 0n) {
      await tx.clanTreasuryTransaction.create({
        data: { clanId, account, amount: -balance, balanceAfter: 0n, reason: 'DISSOLUTION' },
      });
    }
  }
  await tx.clanInvite.deleteMany({ where: { clanId } });
  await tx.clan.update({
    where: { id: clanId },
    data: { treasuryCash: 0n, treasuryBank: 0n, dissolvedAt: new Date() },
  });
}
