/**
 * Notifications of a trip (T-202 follow-up for T-303, user decision 2026-12-11): one when a police
 * control is reached, one on arrival with the result of the control. Both have deterministic ids, so
 * the tick job and the lazy resolution create each exactly once (createMany + skipDuplicates). The
 * result on arrival is read from the journals (refId = control event), not from a second copy.
 */
import type { ControlOutcome, Prisma, PrismaClient } from '@prisma/client';
import type { GameParameters } from '../../domain/index.js';
import { citySummaryView } from '../catalog/catalog.js';

type Db = Prisma.TransactionClient | PrismaClient;

export const TRAVEL_LINK = '/reisen';
export const controlNoticeId = (travelId: string) => `travel-control-${travelId}`;
export const arrivalNoticeId = (travelId: string) => `travel-arrival-${travelId}`;

const CONFISCATING: readonly ControlOutcome[] = ['BRIBE_FAILED', 'COOPERATED', 'TIMED_OUT'];

interface NoticeTrip {
  readonly id: string;
  readonly playerId: string;
  readonly controlTick: number | null;
  readonly controlOutcome: ControlOutcome | null;
  readonly controlEventId: string | null;
  readonly toCity: { id: string; slug: string };
}

/** Ids of the given trips whose control notice does not exist yet. */
export async function missingControlNotices(db: Db, travelIds: readonly string[]): Promise<Set<string>> {
  if (travelIds.length === 0) return new Set();
  const existing = await db.notification.findMany({
    where: { id: { in: travelIds.map(controlNoticeId) } },
    select: { id: true },
  });
  const have = new Set(existing.map((n) => n.id));
  return new Set(travelIds.filter((id) => !have.has(controlNoticeId(id))));
}

/** TRAVEL_CONTROL: the control is reached and waits for a decision (idempotent). */
export async function noticeControl(db: Db, params: GameParameters, t: NoticeTrip, decideUntilTick: number) {
  const to = citySummaryView(params, t.toCity);
  await db.notification.createMany({
    data: [
      {
        id: controlNoticeId(t.id),
        playerId: t.playerId,
        type: 'TRAVEL_CONTROL',
        title: 'Polizeikontrolle',
        body: `Die Polizei hält dich auf dem Weg nach ${to.name} an. Bestechen oder kooperieren?`,
        data: {
          link: TRAVEL_LINK,
          travelId: t.id,
          toCitySlug: to.slug,
          controlTick: t.controlTick,
          decideUntilTick,
        },
      },
    ],
    skipDuplicates: true,
  });
}

/** Bribe and confiscation of a control, from the money and inventory journals (refId = event). */
async function controlResult(db: Db, t: NoticeTrip) {
  if (t.controlOutcome === null || t.controlEventId === null) {
    return { outcome: null, bribePaid: '0', confiscated: null };
  }
  const money = await db.moneyTransaction.groupBy({
    by: ['reason'],
    where: { playerId: t.playerId, refId: t.controlEventId, reason: { in: ['BRIBE', 'CONFISCATION'] } },
    _sum: { amount: true },
  });
  const sum = (r: 'BRIBE' | 'CONFISCATION') => -(money.find((m) => m.reason === r)?._sum.amount ?? 0n);
  let confiscated: { cash: string; goods: Record<string, number> } | null = null;
  if (CONFISCATING.includes(t.controlOutcome)) {
    const moves = await db.inventoryMovement.findMany({
      where: { playerId: t.playerId, refId: t.controlEventId, reason: 'CONFISCATION' },
      select: { delta: true, commodity: { select: { slug: true } } },
    });
    const goods: Record<string, number> = {};
    for (const m of moves) goods[m.commodity.slug] = (goods[m.commodity.slug] ?? 0) - m.delta;
    confiscated = { cash: sum('CONFISCATION').toString(), goods };
  }
  return { outcome: t.controlOutcome, bribePaid: sum('BRIBE').toString(), confiscated };
}

const OUTCOME_TEXT: Record<ControlOutcome, string> = {
  BRIBED: 'Die Bestechung hat geklappt.',
  BRIBE_FAILED: 'Die Bestechung ist gescheitert: Ladung und Bargeld wurden beschlagnahmt.',
  COOPERATED: 'Du hast kooperiert: Ladung und Bargeld wurden beschlagnahmt.',
  TIMED_OUT: 'Du hast nicht entschieden: Ladung und Bargeld wurden beschlagnahmt.',
  NOTHING_FOUND: 'Die Polizei hat nichts gefunden.',
};

/** TRAVEL_ARRIVED: arrival with the result of the control, if there was one (idempotent). */
export async function noticeArrival(db: Db, params: GameParameters, t: NoticeTrip, arrivedTick: number) {
  const to = citySummaryView(params, t.toCity);
  const result = await controlResult(db, t);
  const body = `Du bist in ${to.name} angekommen.${result.outcome ? ` ${OUTCOME_TEXT[result.outcome]}` : ''}`;
  await db.notification.createMany({
    data: [
      {
        id: arrivalNoticeId(t.id),
        playerId: t.playerId,
        type: 'TRAVEL_ARRIVED',
        title: `Angekommen in ${to.name}`,
        body,
        data: { link: TRAVEL_LINK, travelId: t.id, toCitySlug: to.slug, arrivedTick, ...result },
      },
    ],
    skipDuplicates: true,
  });
}
