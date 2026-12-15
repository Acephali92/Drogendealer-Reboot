/**
 * Calendar events (docs/game-design/cities.md F-CTY-04, T-129/T-131): real recurring major
 * events from [calendar_events.<key>] that raise demand (M_d) and police presence (π_eff) in
 * their city. Pure functions, ported 1:1 from docs/game-design/tools/verify.py
 * (easter_sunday, calendar_active, calendar_factors, police_eff) with the names of
 * sim/src/model/calendar.ts, so the simulation can import them (ADR-012). Factors of
 * simultaneous events are multiplied in the order of the TOML keys, starting at 1, exactly like
 * verify.py and the simulation – float multiplication is not associative, so the order matters
 * for bit equality.
 *
 * The relevant date is the calendar date in Europe/Berlin at the start of a tick (one server time
 * for every city, independent of the city's own time zone).
 */
import { loc } from './economy.js';
import { tickStartMs, type TickClock } from './time.js';
import { heatDecaySegments } from './travel.js';
import type { GameParameters } from './parameters/schema.js';

export type CalendarEvent = NonNullable<GameParameters['calendar_events']>[string];

/** A calendar date without time and time zone. */
export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const DAY_MS = 86_400_000;
const pad = (n: number): string => String(n).padStart(2, '0');

/** "YYYY-MM-DD". */
export function isoDate(d: CalendarDate): string {
  return `${String(d.year).padStart(4, '0')}-${pad(d.month)}-${pad(d.day)}`;
}

/** Proleptic day number (days since 1970-01-01) for exact day arithmetic. */
function dayNumber(d: CalendarDate): number {
  return Math.round(Date.UTC(d.year, d.month - 1, d.day) / DAY_MS);
}

function fromDayNumber(n: number): CalendarDate {
  const t = new Date(n * DAY_MS);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/** The date `days` calendar days after `d` (negative = before). */
export function addDays(d: CalendarDate, days: number): CalendarDate {
  return fromDayNumber(dayNumber(d) + days);
}

/** Whole calendar days from `a` to `b` (b − a). */
export function daysBetween(a: CalendarDate, b: CalendarDate): number {
  return dayNumber(b) - dayNumber(a);
}

/** Easter Sunday (Gregorian), anonymous algorithm after Gauß/Meeus/Jones/Butcher. */
export function easterSunday(year: number): CalendarDate {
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
  return { year, month, day };
}

/** The server's calendar time zone (F-CTY-04). */
export const CALENDAR_TIME_ZONE = 'Europe/Berlin';

const berlinFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: CALENDAR_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Calendar date in Europe/Berlin at the server time `ms` (Unix ms), daylight saving time included. */
export function berlinDate(ms: number): CalendarDate {
  if (!Number.isFinite(ms)) throw new RangeError(`invalid time ${ms}`);
  const parts = berlinFormat.formatToParts(ms);
  const part = (type: string): number => Number(parts.find((x) => x.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day') };
}

/** F-CTY-04: the calendar date that applies to a tick – Europe/Berlin at the start of the tick. */
export function tickDate(clock: TickClock, tick: number): CalendarDate {
  return berlinDate(tickStartMs(clock, tick));
}

/** F-CTY-04: is the event active on the given calendar date? */
export function calendarActive(ev: CalendarEvent, date: CalendarDate): boolean {
  if (ev.anchor === 'fixed') {
    const today = `${pad(date.month)}-${pad(date.day)}`;
    const lo = ev.from;
    const hi = ev.to;
    return lo <= hi ? lo <= today && today <= hi : today >= lo || today <= hi;
  }
  const offset = daysBetween(easterSunday(date.year), date);
  return ev.from <= offset && offset <= ev.to;
}

/** Combined effect of all events active on one date. */
export interface CalendarEffects {
  /** Demand factor ∏ f_{e,g} per "city/good"; missing = 1. */
  readonly demand: ReadonlyMap<string, number>;
  /** Police factor ∏ police_e per city; missing = 1. */
  readonly police: ReadonlyMap<string, number>;
  /** Keys of the active events, in TOML order. */
  readonly active: readonly string[];
}

/**
 * F-CTY-04: effects of all events active on `date`. Products start at 1 and run over the events
 * in TOML key order (verify.py calendar_factors, sim calendarEffects).
 */
export function calendarEffects(p: GameParameters, date: CalendarDate): CalendarEffects {
  const demand = new Map<string, number>();
  const police = new Map<string, number>();
  const active: string[] = [];
  for (const [key, ev] of Object.entries(p.calendar_events ?? {})) {
    if (!calendarActive(ev, date)) continue;
    active.push(key);
    for (const [g, f] of Object.entries(ev.demand)) {
      const k = `${ev.city}/${g}`;
      demand.set(k, (demand.get(k) ?? 1) * f);
    }
    police.set(ev.city, (police.get(ev.city) ?? 1) * ev.police);
  }
  return { demand, police, active };
}

/** Demand factor ∏ f_{e,g} of a market (1 without active event). */
export function calendarDemand(effects: CalendarEffects, cid: string, g: string): number {
  return effects.demand.get(`${cid}/${g}`) ?? 1;
}

/**
 * F-CTY-04: π_eff = min(1, π · ∏ police_e). Replaces π in F-CTY-01 (heat decay), F-CTY-02 /
 * F-TRV-04 (controls) and F-RE-05 (raids). Without an active event π_eff = π (π ≤ 1).
 */
export function policeEff(p: GameParameters, cid: string, effects: CalendarEffects): number {
  // Any location; space locations have no calendar events, so π_eff = π there.
  return Math.min(1, loc(p, cid).c.police * (effects.police.get(cid) ?? 1));
}

/** First tick that starts on the calendar day after the day of `tick` (Europe/Berlin, daylight saving time). */
export function firstTickOfNextDay(clock: TickClock, tick: number): number {
  const next = addDays(tickDate(clock, tick), 1);
  const utcMidnight = Date.UTC(next.year, next.month - 1, next.day);
  // Berlin is UTC+1 (CET) or UTC+2 (CEST): local midnight is 1 or 2 hours before UTC midnight.
  const summer = utcMidnight - 2 * 3_600_000;
  const midnight = daysBetween(berlinDate(summer), next) === 0 ? summer : utcMidnight - 3_600_000;
  return Math.max(tick + 1, Math.ceil((midnight - clock.epochMs) / clock.tickLengthMs));
}

/**
 * F-CTY-01 with π_eff (T-133): heat known after tick `fromTick`, decayed to tick `toTick`. Each tick decays
 * with π_eff on its date (Europe/Berlin at the start of the tick), days with equal π_eff in one step.
 */
export function heatAt(
  p: GameParameters,
  clock: TickClock,
  cid: string,
  H: number,
  fromTick: number,
  toTick: number,
): number {
  return heatDecaySegments(
    p,
    H,
    cid,
    fromTick,
    toTick,
    (t) => firstTickOfNextDay(clock, t),
    (c, t) => policeEff(p, c, calendarEffects(p, tickDate(clock, t))),
  );
}

/** One concrete occurrence of an event: inclusive first and last day. */
export interface CalendarOccurrence {
  readonly key: string;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
}

/** The occurrence of an event that starts in the given year. */
export function occurrenceInYear(key: string, ev: CalendarEvent, year: number): CalendarOccurrence {
  if (ev.anchor === 'easter') {
    const e = easterSunday(year);
    return { key, from: addDays(e, ev.from), to: addDays(e, ev.to) };
  }
  const [fm, fd] = ev.from.split('-').map(Number) as [number, number];
  const [tm, td] = ev.to.split('-').map(Number) as [number, number];
  // to < from: the event runs over New Year and ends in the following year.
  const toYear = ev.to < ev.from ? year + 1 : year;
  return { key, from: { year, month: fm, day: fd }, to: { year: toYear, month: tm, day: td } };
}

/**
 * Occurrences that are active on `today` or start within the next `days` days (today + 1 …
 * today + days), sorted by start date, then key. Consistent with calendarActive: a date lies in
 * an occurrence exactly when the event is active on it.
 */
export function upcomingOccurrences(
  p: GameParameters,
  today: CalendarDate,
  days: number,
): Array<CalendarOccurrence & { readonly active: boolean }> {
  if (!Number.isSafeInteger(days) || days < 0) throw new RangeError(`invalid horizon ${days}`);
  const t = dayNumber(today);
  const out: Array<CalendarOccurrence & { active: boolean }> = [];
  const lastYear = addDays(today, days).year;
  for (const [key, ev] of Object.entries(p.calendar_events ?? {})) {
    // The previous year's occurrence can still run (New Year events).
    for (let year = today.year - 1; year <= lastYear; year++) {
      const o = occurrenceInYear(key, ev, year);
      const from = dayNumber(o.from);
      const to = dayNumber(o.to);
      if (to < t || from > t + days) continue;
      out.push({ ...o, active: from <= t });
    }
  }
  return out.sort(
    (a, b) => dayNumber(a.from) - dayNumber(b.from) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

/**
 * Events that start on the date of `tick` compared to the previous tick: active at `tick` but not
 * at `tick − 1` (F-CTY-04 ticker message). Empty for tick 0.
 */
export function startedCalendarEvents(
  p: GameParameters,
  clock: TickClock,
  tick: number,
): CalendarOccurrence[] {
  if (tick <= 0) return [];
  const today = tickDate(clock, tick);
  const before = tickDate(clock, tick - 1);
  if (daysBetween(before, today) === 0) return [];
  const out: CalendarOccurrence[] = [];
  for (const [key, ev] of Object.entries(p.calendar_events ?? {})) {
    if (!calendarActive(ev, today) || calendarActive(ev, before)) continue;
    // The occurrence that contains today starts today, or (New Year) in the previous year.
    const o = [occurrenceInYear(key, ev, today.year), occurrenceInYear(key, ev, today.year - 1)].find(
      (x) => dayNumber(x.from) <= dayNumber(today) && dayNumber(today) <= dayNumber(x.to),
    );
    if (o) out.push(o);
  }
  return out;
}
