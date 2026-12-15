import { describe, expect, it } from 'vitest';
import {
  addDays,
  berlinDate,
  calendarActive,
  calendarDemand,
  calendarEffects,
  controlProbability,
  createTickClock,
  daysBetween,
  easterSunday,
  firstTickOfNextDay,
  heatAt,
  heatDecay,
  heatDecaySegments,
  isoDate,
  occurrenceInYear,
  policeEff,
  startedCalendarEvents,
  tickDate,
  upcomingOccurrences,
  type CalendarDate,
  type GameParameters,
} from '../../src/domain/index.js';
import { parseGameParameters } from '../../src/config/parameters.js';
import { close, formulas, golden, PARAMETERS_TOML, roundsTo, type GoldenCalendarFactors } from './golden.js';

const p = parseGameParameters(PARAMETERS_TOML);
const C = formulas.calendar;
const events = p.calendar_events ?? {};

const date = (iso: string): CalendarDate => {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return { year, month, day };
};
const ex = (id: string) => golden.examples[id] as Record<string, unknown>;

/** Every day of the golden years, in order. */
function goldenDays(): CalendarDate[] {
  const [from, to] = C.active_days.years;
  const out: CalendarDate[] = [];
  for (let d = date(`${from}-01-01`); d.year <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The (date, city) rows of calendarEffects in the golden format, for the cities of `params`. */
function effectRows(params: GameParameters, cities: string[], days: CalendarDate[]): GoldenCalendarFactors[] {
  const rows: GoldenCalendarFactors[] = [];
  for (const d of days) {
    const eff = calendarEffects(params, d);
    for (const city of cities) {
      const demand: Record<string, number> = {};
      for (const [k, f] of eff.demand) if (k.startsWith(`${city}/`)) demand[k.slice(city.length + 1)] = f;
      const police = eff.police.get(city) ?? 1;
      if (Object.keys(demand).length > 0 || police !== 1) {
        rows.push({ date: isoDate(d), city, demand, police, police_eff: policeEff(params, city, eff) });
      }
    }
  }
  return rows;
}

/** The event that runs over New Year (fixed, to < from), taken from parameters.toml. */
const [wrapKey, wrapEvent] = Object.entries(events).find(
  ([, ev]) => ev.anchor === 'fixed' && ev.to < ev.from,
)!;

const byKey = (r: GoldenCalendarFactors) => `${r.date}/${r.city}`;
const sortRows = (rows: GoldenCalendarFactors[]) =>
  [...rows]
    .map((r) => ({ ...r, demand: Object.fromEntries(Object.entries(r.demand).sort()) }))
    .sort((a, b) => (byKey(a) < byKey(b) ? -1 : 1));

describe('calendar examples (EX-CTY-04/05/06, verify.py)', () => {
  it('EX-CTY-04: Oktoberfest raises π_eff in München to the cap of 1 and M_d of cocaine', () => {
    const e = ex('EX-CTY-04');
    const during = calendarEffects(p, date('2027-09-25'));
    expect(p.city.muenchen!.police).toBe(e.pi);
    expect(during.police.get('muenchen')).toBe(e.factor);
    expect(policeEff(p, 'muenchen', during)).toBe(e.pi_eff);
    expect(calendarDemand(during, 'muenchen', 'kokain')).toBe(e.M_d_kokain);
    expect(policeEff(p, 'muenchen', calendarEffects(p, date('2027-10-06')))).toBe(e.pi_eff_after);
  });

  it("EX-CTY-05: New Year's Eve in Berlin runs over the turn of the year", () => {
    const e = ex('EX-CTY-05');
    const ev = events.silvester_berlin!;
    for (const [iso, active] of [
      ['2027-12-29', e['12-29']],
      ['2027-12-30', e['12-30']],
      ['2027-12-31', e['12-31']],
      ['2028-01-01', e['01-01']],
      ['2028-01-02', e['01-02']],
    ] as const) {
      expect(calendarActive(ev, date(iso)), iso).toBe(active);
    }
  });

  it('EX-CTY-06: Easter offsets for carnival and Pentecost', () => {
    const e = ex('EX-CTY-06');
    expect(isoDate(easterSunday(2027))).toBe(e.easter_2027);
    expect(isoDate(easterSunday(2028))).toBe(e.easter_2028);
    for (const key of ['karneval_koeln', 'karneval_der_kulturen']) {
      const o = occurrenceInYear(key, events[key]!, 2027);
      expect([isoDate(o.from), isoDate(o.to)]).toEqual(e[key]);
    }
  });
});

describe('calendar golden vectors (verify.py)', () => {
  it('Easter Sunday 1990–2100', () => {
    for (const { year, date: iso } of C.easter) expect(isoDate(easterSunday(year))).toBe(iso);
  });

  it('active days of every event, whole years incl. New Year and Easter offsets', () => {
    expect(Object.keys(C.active_days.events).sort()).toEqual(Object.keys(events).sort());
    const days = goldenDays();
    for (const [key, ev] of Object.entries(events)) {
      const active = days.filter((d) => calendarActive(ev, d)).map(isoDate);
      expect(active, key).toEqual(C.active_days.events[key]);
    }
  });

  it('demand factors, police factors and π_eff of every city on every event day are bit-equal', () => {
    const rows = effectRows(p, Object.keys(p.city), goldenDays());
    expect(sortRows(rows)).toEqual(sortRows(C.factors));
  });

  it('overlapping events multiply in TOML order, starting at 1 (synthetic events)', () => {
    const synthetic = {
      ...p,
      calendar_events: C.synthetic.events as GameParameters['calendar_events'],
    } as GameParameters;
    const days = C.synthetic.factors.map((r) => date(r.date));
    const unique = [...new Map(days.map((d) => [isoDate(d), d])).values()];
    const rows = effectRows(synthetic, ['berlin', 'hamburg'], unique);
    expect(sortRows(rows)).toEqual(sortRows(C.synthetic.factors));
  });
});

describe('calendar dates (Europe/Berlin at tick start)', () => {
  it('berlinDate switches at local midnight, in winter (UTC+1) and in summer (UTC+2)', () => {
    expect(isoDate(berlinDate(Date.UTC(2027, 11, 31, 22, 59, 59, 999)))).toBe('2027-12-31');
    expect(isoDate(berlinDate(Date.UTC(2027, 11, 31, 23, 0)))).toBe('2028-01-01');
    expect(isoDate(berlinDate(Date.UTC(2027, 11, 31, 23, 30)))).toBe('2028-01-01');
    expect(isoDate(berlinDate(Date.UTC(2027, 6, 14, 21, 59, 59, 999)))).toBe('2027-07-14');
    expect(isoDate(berlinDate(Date.UTC(2027, 6, 14, 22, 0)))).toBe('2027-07-15');
    // Days of the daylight saving time switch (2027-03-28 and 2027-10-31).
    expect(isoDate(berlinDate(Date.UTC(2027, 2, 27, 23, 0)))).toBe('2027-03-28');
    expect(isoDate(berlinDate(Date.UTC(2027, 2, 28, 21, 59)))).toBe('2027-03-28');
    expect(isoDate(berlinDate(Date.UTC(2027, 2, 28, 22, 0)))).toBe('2027-03-29');
    expect(isoDate(berlinDate(Date.UTC(2027, 9, 30, 22, 0)))).toBe('2027-10-31');
    expect(isoDate(berlinDate(Date.UTC(2027, 9, 31, 22, 59)))).toBe('2027-10-31');
    expect(isoDate(berlinDate(Date.UTC(2027, 9, 31, 23, 0)))).toBe('2027-11-01');
  });

  it('tickDate uses the start of the tick', () => {
    const clock = createTickClock(Date.UTC(2027, 11, 31, 22, 0), 10 * 60_000);
    expect(isoDate(tickDate(clock, 5))).toBe('2027-12-31'); // 22:50Z = 23:50 Berlin
    expect(isoDate(tickDate(clock, 6))).toBe('2028-01-01'); // 23:00Z = 00:00 Berlin
  });

  it('day arithmetic over month, year and leap day', () => {
    expect(isoDate(addDays(date('2028-02-28'), 1))).toBe('2028-02-29');
    expect(isoDate(addDays(date('2027-12-31'), 1))).toBe('2028-01-01');
    expect(isoDate(addDays(date('2027-03-28'), -52))).toBe('2027-02-04');
    expect(daysBetween(date('2027-12-30'), date('2028-01-01'))).toBe(2);
  });
});

describe('occurrences (GET /calendar-events)', () => {
  it('a date lies in an occurrence exactly when the event is active on it', () => {
    for (const d of goldenDays()) {
      const listed = new Set(
        upcomingOccurrences(p, d, 0)
          .filter((o) => o.active)
          .map((o) => o.key),
      );
      const active = new Set(Object.keys(events).filter((k) => calendarActive(events[k]!, d)));
      expect(listed, isoDate(d)).toEqual(active);
    }
  });

  it('New Year: the occurrence that started last year is still listed as active', () => {
    const o = occurrenceInYear(wrapKey, wrapEvent, 2027);
    expect([o.from.year, o.to.year]).toEqual([2027, 2028]);
    const listed = upcomingOccurrences(p, o.to, 0).find((x) => x.key === wrapKey);
    expect(listed).toEqual({ ...o, active: true });
  });

  it('upcoming events start within the horizon and are sorted by start date', () => {
    const today = date('2027-12-01');
    const list = upcomingOccurrences(p, today, 60);
    expect(list.length).toBeGreaterThan(0);
    for (const o of list) {
      expect(daysBetween(today, o.from)).toBeLessThanOrEqual(60);
      expect(daysBetween(today, o.to)).toBeGreaterThanOrEqual(0);
      expect(o.active).toBe(daysBetween(o.from, today) >= 0);
    }
    const starts = list.map((o) => isoDate(o.from));
    expect(starts).toEqual([...starts].sort());
    // Within 300 days no event is listed twice; within 366 days every event is listed.
    const near = upcomingOccurrences(p, today, 300).map((o) => o.key);
    expect(new Set(near).size).toBe(near.length);
    expect(new Set(upcomingOccurrences(p, today, 366).map((o) => o.key)).size).toBe(
      Object.keys(events).length,
    );
  });
});

describe('ticker: events that start with a tick', () => {
  it('reports an event on the first tick of its first day only', () => {
    // 10-minute ticks; tick 6 starts at Berlin midnight of the New Year event's first day (CET, UTC+1).
    const o = occurrenceInYear(wrapKey, wrapEvent, 2027);
    const midnight = Date.UTC(o.from.year, o.from.month - 1, o.from.day) - 3_600_000;
    const clock = createTickClock(midnight - 6 * 10 * 60_000, 10 * 60_000);
    const startsAt = (tick: number) => startedCalendarEvents(p, clock, tick).filter((x) => x.key === wrapKey);
    expect(startsAt(5)).toEqual([]);
    expect(startsAt(6)).toEqual([o]);
    expect(startsAt(7)).toEqual([]);
    // The next midnight (tick 6 + 144) continues the event: no second message.
    expect(startsAt(150)).toEqual([]);
    expect(startedCalendarEvents(p, clock, 0)).toEqual([]);
  });

  it('every start in the golden years matches the first active day', () => {
    const days = goldenDays();
    for (const [key, ev] of Object.entries(events)) {
      const starts = days
        .filter((d, i) => calendarActive(ev, d) && (i === 0 ? false : !calendarActive(ev, days[i - 1]!)))
        .map(isoDate);
      for (const iso of starts) {
        const d = date(iso);
        // Tick 1 starts at Berlin midnight of `d` (CET or CEST): 10-minute ticks from one tick before.
        const midnightUtc = Date.UTC(d.year, d.month - 1, d.day) - berlinOffsetHours(d) * 3_600_000;
        const c = createTickClock(midnightUtc - 10 * 60_000, 10 * 60_000);
        const o = startedCalendarEvents(p, c, 1).find((x) => x.key === key);
        expect(o && isoDate(o.from), `${key} ${iso}`).toBe(iso);
      }
    }
  });
});

/** UTC offset of Berlin at local midnight of `d` (1 or 2), from berlinDate itself. */
function berlinOffsetHours(d: CalendarDate): number {
  const utcMidnight = Date.UTC(d.year, d.month - 1, d.day);
  return isoDate(berlinDate(utcMidnight - 2 * 3_600_000)) === isoDate(d) ? 2 : 1;
}

describe('controls with π_eff (F-CTY-04 in F-TRV-04)', () => {
  const cargo = { kokain: 200 };

  it('without calendar events, policeOf = π gives bit-equal results to the default', () => {
    const none = calendarEffects(p, date('2027-03-01'));
    for (const [a, b] of [
      ['berlin', 'hamburg'],
      ['muenchen', 'koeln'],
    ] as const) {
      const base = controlProbability(p, a, b, cargo, 30, 0.1, 4);
      expect(controlProbability(p, a, b, cargo, 30, 0.1, 4, (c) => policeEff(p, c, none))).toEqual(base);
    }
  });

  it('during Oktoberfest the mean police strength uses π_eff of München', () => {
    const during = calendarEffects(p, date('2027-09-25'));
    const c = controlProbability(p, 'muenchen', 'berlin', cargo, 0, 0, 0, (cid) => policeEff(p, cid, during));
    expect(c.policeAvg).toBe(
      (Math.min(1, p.city.muenchen!.police * events.oktoberfest!.police) + p.city.berlin!.police) / 2,
    );
    expect(c.pSeg).toBeGreaterThan(controlProbability(p, 'muenchen', 'berlin', cargo, 0, 0, 0).pSeg);
  });

  it('policeEff rejects unknown cities', () => {
    expect(() => policeEff(p, 'atlantis', calendarEffects(p, date('2027-01-01')))).toThrow(RangeError);
  });
});

describe('heat decay with π_eff per day (F-CTY-01 + F-CTY-04, T-133)', () => {
  const TEN_MIN = 10 * 60_000;

  it('firstTickOfNextDay: Berlin midnight in winter, summer and on both daylight saving days', () => {
    // Epoch at Berlin midnight of 2027-03-27 (UTC+1): that day has 144 ticks, 03-28 (spring) 138, 03-29 144.
    const spring = createTickClock(Date.UTC(2027, 2, 26, 23, 0), TEN_MIN);
    expect(firstTickOfNextDay(spring, 0)).toBe(144);
    expect(firstTickOfNextDay(spring, 143)).toBe(144);
    expect(firstTickOfNextDay(spring, 144)).toBe(144 + 138);
    expect(firstTickOfNextDay(spring, 144 + 138)).toBe(144 + 138 + 144);
    // Autumn: epoch at Berlin midnight of 2027-10-30 (UTC+2); 10-30 has 144 ticks, 10-31 150.
    const autumn = createTickClock(Date.UTC(2027, 9, 29, 22, 0), TEN_MIN);
    expect(firstTickOfNextDay(autumn, 0)).toBe(144);
    expect(firstTickOfNextDay(autumn, 144)).toBe(144 + 150);
    // Every result is the first tick of a new date.
    for (const clock of [spring, autumn]) {
      for (let t = 0; t < 600; t += 7) {
        const n = firstTickOfNextDay(clock, t);
        expect(daysBetween(tickDate(clock, t), tickDate(clock, n))).toBe(1);
        expect(daysBetween(tickDate(clock, t), tickDate(clock, n - 1))).toBe(0);
      }
    }
  });

  it('without a change of π_eff the decay is bit-equal to heatDecay over many days', () => {
    // A city and a span of 20 days without its events.
    const clock = createTickClock(Date.UTC(2027, 2, 1, 0, 0), TEN_MIN);
    for (const cid of Object.keys(p.city)) {
      const quiet = [0, 2_880].every((t) => !calendarEffects(p, tickDate(clock, t)).police.has(cid));
      if (!quiet) continue;
      expect(heatAt(p, clock, cid, 73.5, 5, 2_880)).toBe(heatDecay(p, 73.5, cid, 2_875));
    }
    // The simulation's day model (144 ticks per day, constant π) gives the same.
    const sim = heatDecaySegments(
      p,
      40,
      'berlin',
      100,
      5_000,
      (t) => (Math.floor(t / 144) + 1) * 144,
      (c) => p.city[c]!.police,
    );
    expect(sim).toBe(heatDecay(p, 40, 'berlin', 4_900));
  });

  it('across the start of an event day: π before midnight, π_eff after, multiplied in this order', () => {
    // The New Year event (fixed, to < from) of parameters.toml; tick 6 starts at Berlin midnight of its first day.
    const [, ev] = Object.entries(events).find(([, e]) => e.anchor === 'fixed' && e.to < e.from)!;
    const o = occurrenceInYear('x', ev, 2027);
    const midnight = Date.UTC(o.from.year, o.from.month - 1, o.from.day) - 3_600_000;
    const clock = createTickClock(midnight - 6 * TEN_MIN, TEN_MIN);
    const pi = p.city[ev.city]!.police;
    const piEff = Math.min(1, pi * ev.police);
    expect(piEff).not.toBe(pi);
    // Heat known after tick 2, read at tick 20: ticks 3–5 with π, ticks 6–20 with π_eff.
    expect(heatAt(p, clock, ev.city, 50, 2, 20)).toBe(
      heatDecay(p, heatDecay(p, 50, ev.city, 3, pi), ev.city, 15, piEff),
    );
    // Per tick it is the same up to rounding.
    let h = 50;
    for (let k = 3; k <= 20; k++) h = heatDecay(p, h, ev.city, 1, k < 6 ? pi : piEff);
    expect(Math.abs(heatAt(p, clock, ev.city, 50, 2, 20) - h)).toBeLessThan(1e-12);
    // More police means slower decay.
    expect(heatAt(p, clock, ev.city, 50, 2, 20)).toBeGreaterThan(heatDecay(p, 50, ev.city, 18));
  });

  it('asks for the police strength once per day; edge cases', () => {
    const calls: number[] = [];
    const h = heatDecaySegments(
      p,
      10,
      'hamburg',
      0,
      500,
      (t) => (Math.floor(t / 144) + 1) * 144,
      (_c, t) => {
        calls.push(t);
        return p.city.hamburg!.police;
      },
    );
    expect(calls).toEqual([1, 144, 288, 432]);
    expect(h).toBe(heatDecay(p, 10, 'hamburg', 500));
    const any = () => 0.5;
    const day = (t: number) => t + 10;
    expect(heatDecaySegments(p, 0, 'hamburg', 0, 500, day, any)).toBe(0);
    expect(heatDecaySegments(p, 33, 'hamburg', 7, 7, day, any)).toBe(33);
    expect(() => heatDecaySegments(p, 33, 'hamburg', 8, 7, day, any)).toThrow(RangeError);
    expect(() => heatDecaySegments(p, 33, 'hamburg', 0, 9, (t) => t, any)).toThrow(RangeError);
    // Space locations decay with their own π (no calendar events there).
    const space = Object.keys(p.space_location)[0]!;
    const clock = createTickClock(Date.UTC(2027, 2, 1), TEN_MIN);
    expect(heatAt(p, clock, space, 20, 0, 300)).toBe(heatDecay(p, 20, space, 300));
  });
});

// T-133 WIP: runs as soon as the golden vectors contain EX-CTY-07 and the grid (verify.py from PR #122).
// The gate is removed before the T-133 PR.
describe.runIf(golden.examples['EX-CTY-07'] !== undefined && formulas.heat_calendar !== undefined)(
  'heat decay per Berlin day against verify.py (heat_decay_calendar, EX-CTY-07, T-133)',
  () => {
    const tickMs = p.meta.tick_minutes * 60_000;

    it('EX-CTY-07: Berlin over the start of Silvester, segments, π_eff and daylight saving days', () => {
      const e = ex('EX-CTY-07');
      const segments = e.segments as Array<[string, number]>;
      // Epoch: local midnight Europe/Berlin of the first segment's day (UTC+1 in winter).
      const first = date(segments[0]![0]);
      const clock = createTickClock(Date.UTC(first.year, first.month - 1, first.day) - 3_600_000, tickMs);
      const n = segments.reduce((sum, [, m]) => sum + m, 0);
      const from = 155 - n;
      const to = 155;
      expect(isoDate(tickDate(clock, from + 1))).toBe(segments[0]![0]);
      expect(firstTickOfNextDay(clock, from + 1) - (from + 1)).toBe(segments[0]![1]);
      expect(isoDate(tickDate(clock, to))).toBe(segments[1]![0]);
      const pis = [from + 1, to].map((t) => policeEff(p, 'berlin', calendarEffects(p, tickDate(clock, t))));
      expect(pis).toEqual(e.pi_eff);

      expect(roundsTo(heatAt(p, clock, 'berlin', 50, from, to), e.H_piecewise, 4)).toBe(true);
      expect(roundsTo(heatDecay(p, 50, 'berlin', n), e.H_plain, 4)).toBe(true);
      expect(roundsTo(heatDecay(p, 50, 'berlin', n, pis[1]), e.H_read_day, 4)).toBe(true);

      // Ticks on the daylight saving days: from the first tick of the day to the first of the next.
      for (const [key, iso] of [
        ['ticks_2028_03_26', '2028-03-26'],
        ['ticks_2028_10_29', '2028-10-29'],
      ] as const) {
        let t = 0;
        while (isoDate(tickDate(clock, t)) !== iso) t = firstTickOfNextDay(clock, t);
        expect(firstTickOfNextDay(clock, t) - t, key).toBe(e[key]);
      }
    });

    it('every city, epoch and interval matches verify.py (pow: relative 1e-12, BACKEND_TESTING §5)', () => {
      const grid = formulas.heat_calendar!;
      expect(grid.length).toBeGreaterThan(0);
      expect(new Set(grid.map((r) => r.city))).toEqual(new Set(Object.keys(p.city)));
      for (const r of grid) {
        const clock = createTickClock(r.epochMs, tickMs);
        const actual = heatAt(p, clock, r.city, r.H, r.from, r.to);
        expect(
          close(actual, r.value),
          `${r.epochMs} ${r.city} (${r.from}, ${r.to}] ${actual} ${r.value}`,
        ).toBe(true);
      }
    });
  },
);
