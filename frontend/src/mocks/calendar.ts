/**
 * Mock für GET /calendar-events (T-131/T-132). Löst die Kalender-Events aus parameters.toml in konkrete
 * Termine auf (Osterversatz, Jahreswechsel). Keine Spiellogik-Referenz: verbindlich ist das Backend (Agent 3).
 */
import type * as C from '@/api/contract';
import { CALENDAR_EVENTS, CITIES, type CalendarEventSeed } from './data';

const DAY = 86_400_000;
const toDate = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Ostersonntag (gregorianisch, Meeus/Jones/Butcher) als ISO-Datum. */
export function easterSunday(year: number): string {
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
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Ausgabe eines Events, die im Jahr `year` beginnt. */
export function occurrence(e: CalendarEventSeed, year: number): { from: string; to: string } {
  if (e.anchor === 'easter') {
    const easter = toDate(easterSunday(year));
    return { from: toIso(easter + Number(e.from) * DAY), to: toIso(easter + Number(e.to) * DAY) };
  }
  const from = `${year}-${String(e.from)}`;
  const crossesYear = String(e.to) < String(e.from);
  return { from, to: `${crossesYear ? year + 1 : year}-${String(e.to)}` };
}

/** Heutiges Datum in Europe/Berlin. Im Mock per localStorage `dd-mock-today` (YYYY-MM-DD) überschreibbar. */
export function mockToday(now = Date.now()): string {
  try {
    const o = localStorage.getItem('dd-mock-today');
    if (o && /^\d{4}-\d{2}-\d{2}$/.test(o)) return o;
  } catch {
    /* kein Speicher */
  }
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);
}

export function calendarEvents(today: string, days: number, citySlug?: string): C.CalendarEventsDto {
  const t = toDate(today);
  const horizon = t + days * DAY;
  const year = Number(today.slice(0, 4));
  const out: C.CalendarEventDto[] = [];
  for (const e of CALENDAR_EVENTS) {
    if (citySlug && e.city !== citySlug) continue;
    const city = CITIES.find((c) => c.slug === e.city);
    if (!city) continue;
    for (const y of [year - 1, year, year + 1]) {
      const o = occurrence(e, y);
      const from = toDate(o.from);
      const to = toDate(o.to);
      const active = from <= t && t <= to;
      if (!active && !(from > t && from <= horizon)) continue;
      out.push({
        key: e.key,
        name: e.name,
        city: { id: `city_${city.slug}`, slug: city.slug, name: city.name },
        from: o.from,
        to: o.to,
        active,
        demandGoods: Object.entries(e.demand)
          .filter(([, f]) => f > 1)
          .map(([slug]) => slug),
        morePolice: e.police > 1,
      });
    }
  }
  out.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) || a.from.localeCompare(b.from) || a.key.localeCompare(b.key),
  );
  return { today, events: out };
}
