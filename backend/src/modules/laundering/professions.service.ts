/**
 * XP per profession field (professions.md §2/§5, F-PRF-01/02). XP only grows; the level is derived with
 * domain `level()` whenever it is needed (never stored).
 */
import type { Prisma, PrismaClient } from '@prisma/client';

type Db = Prisma.TransactionClient | PrismaClient;

/** Current XP of a field (0 if the player never gained any). */
export async function professionXp(db: Db, playerId: string, field: string): Promise<number> {
  const row = await db.playerProfession.findUnique({ where: { playerId_field: { playerId, field } } });
  return row?.xp ?? 0;
}

/** Adds XP to a field and returns the new total. */
export async function addProfessionXp(
  db: Db,
  playerId: string,
  field: string,
  gained: number,
): Promise<number> {
  if (!Number.isSafeInteger(gained) || gained < 0) throw new RangeError(`invalid XP gain ${gained}`);
  const row = await db.playerProfession.upsert({
    where: { playerId_field: { playerId, field } },
    create: { playerId, field, xp: gained },
    update: { xp: { increment: gained } },
  });
  return row.xp;
}
