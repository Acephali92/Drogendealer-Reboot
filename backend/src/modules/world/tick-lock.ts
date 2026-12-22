/**
 * Tick lock (T-134, TD-033): one advisory lock that orders the tick job before or after every player action.
 *
 * The tick job takes it exclusively (`lockTickExclusive`), every state-changing player action takes it
 * shared (`lockTickShared`), both as the FIRST lock of their transaction. Player actions therefore run in
 * parallel with each other but never interleave with a tick.
 *
 * Why: without it, trade locks Player → MarketState while the tick job locks MarketState (markets) →
 * Player (papers: bookMoney, addHeat). Two transactions taking the same two rows in opposite order
 * deadlock (40P01, reproduced by the DB review on 2026-12-15).
 *
 * Lock order in every writing transaction:
 *   1. tick lock (shared for player actions, exclusive for the tick),
 *   2. Player row(s) (FOR UPDATE),
 *   3. everything else (MarketState, PlayerCityHeat, Travel, …).
 *
 * Taking it first matters: a transaction that already holds row locks and then waits for the tick lock
 * behind a queued tick could deadlock again. Nothing may be locked before it.
 */
import type { Prisma } from '@prisma/client';

/** Advisory lock key of the tick (pg_advisory_xact_lock / pg_advisory_xact_lock_shared). */
export const TICK_LOCK_KEY = 104;

/** The tick job: waits until no player action runs, then blocks new ones until the tick commits. */
export async function lockTickExclusive(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TICK_LOCK_KEY}::bigint)`;
}

/** A player action: runs alongside other player actions, waits while a tick runs. */
export async function lockTickShared(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${TICK_LOCK_KEY}::bigint)`;
}
