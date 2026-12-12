/**
 * Kalender-Events (T-129, ADR-025 Punkt 5): echte Großevents mit festen Terminen.
 * Struktur laut Agent 2 (`[calendar_events.<key>]` in parameters.toml):
 *   name, city, anchor = "fixed" | "easter",
 *   from/to: bei "fixed" "MM-DD" (inklusive, über den Jahreswechsel erlaubt, wenn to < from),
 *            bei "easter" ganze Tage Versatz zum Ostersonntag (Gauß/Meeus),
 *   demand = { <ware> = f } (Agent 5, Nachfrage-Faktor auf M_d), police = f (Agent 2, π_eff = min(1, π · f)).
 * Die Simulation rechnet in Spieltagen; ein Spieltag d entspricht dem Datum `start + d` (UTC-Kalendertage,
 * im Spiel: Datum in Europe/Berlin zum Tick-Beginn).
 */

export interface CalendarEvent {
  name: string;
  city: string;
  anchor: 'fixed' | 'easter';
  from: string | number;
  to: string | number;
  demand?: Record<string, number>;
  police?: number;
}

/** Ostersonntag (gregorianisch) nach dem anonymen Algorithmus von Gauß/Meeus/Jones/Butcher. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

const DAY_MS = 86_400_000;

/** Datum des Spieltags `day` ab dem Startdatum `start` ("YYYY-MM-DD"), als UTC-Mitternacht. */
export function dateOfDay(start: string, day: number): Date {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + day * DAY_MS);
}

const mmdd = (date: Date): string => `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;

export function isActive(ev: CalendarEvent, date: Date): boolean {
  if (ev.anchor === 'fixed') {
    const today = mmdd(date);
    const from = String(ev.from);
    const to = String(ev.to);
    return to >= from ? today >= from && today <= to : today >= from || today <= to;
  }
  const year = date.getUTCFullYear();
  const e = easterSunday(year);
  const offset = Math.round((date.getTime() - Date.UTC(year, e.month - 1, e.day)) / DAY_MS);
  return offset >= Number(ev.from) && offset <= Number(ev.to);
}

/** Wirkung aller an einem Datum aktiven Events: Nachfrage-Faktor je "stadt/ware" und Polizei-Faktor je Stadt (multipliziert). */
export function calendarEffects(events: Record<string, CalendarEvent>, date: Date): { demand: Map<string, number>; police: Map<string, number>; active: string[] } {
  const demand = new Map<string, number>();
  const police = new Map<string, number>();
  const active: string[] = [];
  for (const [key, ev] of Object.entries(events)) {
    if (!isActive(ev, date)) continue;
    active.push(key);
    for (const [g, f] of Object.entries(ev.demand ?? {})) demand.set(`${ev.city}/${g}`, (demand.get(`${ev.city}/${g}`) ?? 1) * f);
    if (ev.police !== undefined) police.set(ev.city, (police.get(ev.city) ?? 1) * ev.police);
  }
  return { demand, police, active };
}
