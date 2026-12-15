/**
 * Kalender-Events (T-129, ADR-025 Punkt 5): echte Großevents mit festen Terminen.
 * Struktur laut Agent 2 (`[calendar_events.<key>]` in parameters.toml):
 *   name, city, anchor = "fixed" | "easter",
 *   from/to: bei "fixed" "MM-DD" (inklusive, über den Jahreswechsel erlaubt, wenn to < from),
 *            bei "easter" ganze Tage Versatz zum Ostersonntag (Gauß/Meeus),
 *   demand = { <ware> = f } (Agent 5, Nachfrage-Faktor auf M_d), police = f (Agent 2, π_eff = min(1, π · f)).
 * Die Simulation rechnet in Spieltagen; ein Spieltag d entspricht dem Datum `start + d` (Kalendertage,
 * im Spiel: Datum in Europe/Berlin zum Tick-Beginn).
 *
 * Adapter (ADR-012): Datumslogik und Wirkung kommen aus backend/src/domain/calendar.ts (T-131).
 * Eigen ist nur der Sim-Typ `CalendarEvent` mit optionalem `demand`/`police` (Tests mit Teil-Events).
 */
import * as C from '../../../backend/src/domain/calendar.js';
import type { GameParameters } from '../../../backend/src/domain/parameters/schema.js';

export type CalendarDate = C.CalendarDate;

export interface CalendarEvent {
  name: string;
  city: string;
  anchor: 'fixed' | 'easter';
  from: string | number;
  to: string | number;
  demand?: Record<string, number>;
  police?: number;
}

/** Ostersonntag (gregorianisch) nach Gauß/Meeus/Jones/Butcher (Domain). */
export function easterSunday(year: number): { month: number; day: number } {
  const e = C.easterSunday(year);
  return { month: e.month, day: e.day };
}

/** Datum des Spieltags `day` ab dem Startdatum `start` ("YYYY-MM-DD"). */
export function dateOfDay(start: string, day: number): CalendarDate {
  const [year, month, d] = start.split('-').map(Number) as [number, number, number];
  return C.addDays({ year, month, day: d }, day);
}

/** Domain-Event: `demand` und `police` sind dort Pflicht (fehlend = keine Wirkung). */
const toDomain = (ev: CalendarEvent): C.CalendarEvent => ({ ...ev, demand: ev.demand ?? {}, police: ev.police ?? 1 }) as C.CalendarEvent;

/** F-CTY-04: Ist das Event an diesem Datum aktiv? (Domain) */
export const isActive = (ev: CalendarEvent, date: CalendarDate): boolean => C.calendarActive(toDomain(ev), date);

/** Wirkung aller an einem Datum aktiven Events: Nachfrage-Faktor je "stadt/ware" und Polizei-Faktor je Stadt (Domain). */
export function calendarEffects(events: Record<string, CalendarEvent>, date: CalendarDate): C.CalendarEffects {
  const calendar_events = Object.fromEntries(Object.entries(events).map(([k, ev]) => [k, toDomain(ev)]));
  return C.calendarEffects({ calendar_events } as unknown as GameParameters, date);
}
