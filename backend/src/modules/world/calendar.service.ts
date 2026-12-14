/**
 * Calendar events (F-CTY-04, T-131): read-only list of active and upcoming events. The effects on
 * demand and police are applied where they matter (trade.service, travel.service). This view shows
 * them only qualitatively – which goods are in demand, whether there is more police – without factors
 * or π_eff (display rule of Agent 2, cities.md F-CTY-04).
 */
import type { PrismaClient } from '@prisma/client';
import { isoDate, tickDate, upcomingOccurrences, type GameParameters } from '../../domain/index.js';
import { notFound } from '../../lib/errors.js';
import { citySummaryView } from '../catalog/catalog.js';
import { catalogRowSelect } from './world.selects.js';
import { currentTick, type WorldRuntime } from './world-clock.js';

const own = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/**
 * GET /calendar-events?days&city: events active today or starting within `days` days (dates in
 * Europe/Berlin at the current tick), optionally of one location. Active events first, then by start.
 */
export async function listCalendarEvents(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  days: number,
  citySlug?: string,
) {
  if (citySlug !== undefined && !own(params.city, citySlug) && !own(params.space_location, citySlug)) {
    throw notFound('CITY_NOT_FOUND', `City '${citySlug}' does not exist`);
  }
  const tick = await currentTick(prisma);
  const today = tickDate(world.clock, tick);
  const occurrences = upcomingOccurrences(params, today, days)
    .map((o) => ({ ...o, ev: params.calendar_events![o.key]! }))
    .filter((o) => citySlug === undefined || o.ev.city === citySlug)
    .sort((a, b) => Number(b.active) - Number(a.active)); // stable: keeps the start order within each group
  const slugs = [...new Set(occurrences.map((o) => o.ev.city))];
  const rows = await prisma.city.findMany({ where: { slug: { in: slugs } }, select: catalogRowSelect });
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return {
    today: isoDate(today),
    events: occurrences.map(({ key, ev, from, to, active }) => {
      const city = bySlug.get(ev.city);
      // Cities come from parameters.toml and are synced at startup; a missing row is a broken world.
      if (!city) throw new Error(`calendar event ${key}: city ${ev.city} has no City row`);
      return {
        key,
        name: ev.name,
        city: citySummaryView(params, city),
        from: isoDate(from),
        to: isoDate(to),
        active,
        demandGoods: Object.entries(ev.demand)
          .filter(([, f]) => f > 1)
          .map(([g]) => g),
        morePolice: ev.police > 1,
      };
    }),
  };
}
