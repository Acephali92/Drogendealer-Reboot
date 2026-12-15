/**
 * "Diskretistan-Papers" (F-ML-09), tick step 5 (laundering, game design README §4), T-121.
 *
 * Once per game day (the tick at the day boundary) every player with foundation (W4) credits in the
 * last papers_lookback_ticks is rolled: U(seed, t, "papers/<player>", 0) < papers_probability_per_day.
 * On a hit ⌈papers_confiscation_rate · Σ W4 credits⌉ is confiscated from the bank account (at most down
 * to 0, no debt) and heat += papers_heat in the player's current city – while travelling in the
 * destination city of the trip (like F-TRV-06; Agent 2, PR #52). Every roll is journaled
 * (GameEvent PAPERS with p and U), each player as an action of its own (correlationId).
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { papersEvent, uniform, type GameParameters } from '../../domain/index.js';
import { setJournalContext } from '../journal/context.js';
import { bookMoney } from '../money/ledger.js';
import { addHeat } from '../player/heat.js';
import type { WorldRuntime } from '../world/world-clock.js';
import { recordGameEvent } from './control.service.js';

/** True for the tick that starts a new game day (tick 0 = world creation is never processed). */
export const isDayStart = (params: GameParameters, tick: number) => tick % params.meta.ticks_per_day === 0;

export async function papersStep(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: Pick<WorldRuntime, 'seed' | 'clock'>,
  tick: number,
): Promise<{ rolled: number; revealed: number }> {
  const t = params.laundering.tiers.foundation;
  const since = tick - t.papers_lookback_ticks;
  const candidates = await tx.$queryRaw<{ playerId: string; credits: bigint }[]>`
    SELECT e."playerId", SUM(e."bankCredit")::bigint AS "credits"
    FROM "LaunderingEntry" e JOIN "Player" p ON p."id" = e."playerId"
    WHERE e."tier" = 'FOUNDATION' AND e."tick" > ${since} AND e."tick" <= ${tick} AND p."status" <> 'DELETED'
    GROUP BY e."playerId"
    ORDER BY e."playerId"`;
  let revealed = 0;
  for (const c of candidates) {
    await setJournalContext(tx, { tick, actor: { type: 'SYSTEM' }, correlationId: randomUUID() });
    const player = await tx.player.findUniqueOrThrow({
      where: { id: c.playerId },
      select: {
        bank: true,
        currentCityId: true,
        travels: { where: { status: 'IN_PROGRESS' }, select: { toCityId: true }, take: 1 },
      },
    });
    // Heat city: the current city, or the destination of a running trip (like F-TRV-06, Agent 2 in #52).
    const heatCityId = player.currentCityId ?? player.travels[0]?.toCityId ?? null;
    const due = papersEvent(params, c.credits).confiscated;
    const confiscated = player.bank < due ? player.bank : due;
    const roll = uniform(world.seed, tick, `papers/${c.playerId}`, 0);
    const event = await recordGameEvent(tx, {
      type: 'PAPERS',
      playerId: c.playerId,
      cityId: heatCityId,
      probability: t.papers_probability_per_day,
      roll,
      detail: {
        credits: c.credits.toString(),
        confiscated: roll < t.papers_probability_per_day ? confiscated.toString() : '0',
      },
    });
    if (!event.occurred) continue;
    revealed++;
    await bookMoney(tx, {
      playerId: c.playerId,
      account: 'BANK',
      amount: -confiscated,
      reason: 'CONFISCATION',
      refId: event.id,
    });
    if (heatCityId) await addHeat(tx, params, world.clock, tick, c.playerId, heatCityId, t.papers_heat);
  }
  return { rolled: candidates.length, revealed };
}
