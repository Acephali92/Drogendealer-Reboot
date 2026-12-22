/**
 * T-129 Kalender-Events: Datumslogik und Wirkung in der Welt; T-133 Heat-Zerfall mit π_eff je Tag.
 */
import { describe, expect, it } from 'vitest';
import { calendarEffects, type CalendarEvent, dateOfDay, easterSunday, isActive } from '../src/model/calendar.js';
import { loadParams, loadProposals, paramsAvailable } from '../src/params.js';
import { heatDecay } from '../src/model/travel.js';
import { runSeed, type Scenario } from '../src/run.js';
import { World } from '../src/world.js';

const d = (s: string) => dateOfDay(s, 0);

describe('Kalender-Events (T-129)', () => {
  it('Ostersonntag nach Gauß/Meeus', () => {
    expect(easterSunday(2025)).toEqual({ month: 4, day: 20 });
    expect(easterSunday(2026)).toEqual({ month: 4, day: 5 });
    expect(easterSunday(2027)).toEqual({ month: 3, day: 28 });
    expect(easterSunday(2028)).toEqual({ month: 4, day: 16 });
  });

  it('feste Termine inklusive, auch über den Jahreswechsel', () => {
    const okt: CalendarEvent = { name: 'Oktoberfest', city: 'muenchen', anchor: 'fixed', from: '09-20', to: '10-05' };
    expect(isActive(okt, d('2027-09-19'))).toBe(false);
    expect(isActive(okt, d('2027-09-20'))).toBe(true);
    expect(isActive(okt, d('2027-10-05'))).toBe(true);
    expect(isActive(okt, d('2027-10-06'))).toBe(false);
    const sil: CalendarEvent = { name: 'Silvester', city: 'berlin', anchor: 'fixed', from: '12-30', to: '01-01' };
    expect(isActive(sil, d('2027-12-29'))).toBe(false);
    expect(isActive(sil, d('2027-12-31'))).toBe(true);
    expect(isActive(sil, d('2028-01-01'))).toBe(true);
    expect(isActive(sil, d('2028-01-02'))).toBe(false);
  });

  it('Termine relativ zu Ostern (Kölner Straßenkarneval −52 … −47, Pfingsten +48 … +50)', () => {
    const karneval: CalendarEvent = { name: 'Karneval', city: 'koeln', anchor: 'easter', from: -52, to: -47 };
    // Ostern 2027: 28.03. → −52 = Weiberfastnacht 04.02., −48 = Rosenmontag 08.02., −47 = Fastnachtsdienstag 09.02.
    expect(isActive(karneval, d('2027-02-03'))).toBe(false);
    expect(isActive(karneval, d('2027-02-04'))).toBe(true);
    expect(isActive(karneval, d('2027-02-08'))).toBe(true);
    expect(isActive(karneval, d('2027-02-09'))).toBe(true);
    expect(isActive(karneval, d('2027-02-10'))).toBe(false);
    const pfingsten: CalendarEvent = { name: 'Karneval der Kulturen', city: 'berlin', anchor: 'easter', from: 48, to: 50 };
    expect(isActive(pfingsten, d('2027-05-15'))).toBe(true); // Pfingstsamstag 2027
    expect(isActive(pfingsten, d('2027-05-18'))).toBe(false);
  });

  it('gleichzeitige Events multiplizieren ihre Faktoren', () => {
    const ev: Record<string, CalendarEvent> = {
      a: { name: 'A', city: 'berlin', anchor: 'fixed', from: '12-30', to: '01-01', demand: { kokain: 1.4 }, police: 1.4 },
      b: { name: 'B', city: 'berlin', anchor: 'fixed', from: '12-31', to: '12-31', demand: { kokain: 1.1 }, police: 1.1 },
      c: { name: 'C', city: 'prag', anchor: 'fixed', from: '12-30', to: '01-01', police: 1.2 },
    };
    const e = calendarEffects(ev, d('2027-12-31'));
    expect([...e.active].sort()).toEqual(['a', 'b', 'c']);
    expect(e.demand.get('berlin/kokain')).toBeCloseTo(1.54, 10);
    expect(e.police.get('berlin')).toBeCloseTo(1.54, 10);
    expect(e.police.get('prag')).toBeCloseTo(1.2, 10);
  });

  it.skipIf(!paramsAvailable())('ohne calendarStart bzw. ohne Events ändert sich nichts (gleicher Hash)', () => {
    // Unabhängig vom echten Kalender in parameters.toml: leere Events ergeben calendar = null (world.ts).
    const p0 = loadParams().data;
    const p = { ...p0, calendar_events: {} } as typeof p0;
    const pr = loadProposals().data;
    const sc: Scenario = { id: 'cal', title: 'cal', days: 3, seeds: 1, background: 10, tracked: ['A', 'B'], options: { economyExt: false, npc: true, npcIntensity: 1, safetyNet: false, adr023: true, laundering: true, loanShark: true }, checkpoints: [3] };
    const ohneStart = runSeed(p0, pr, sc, 'cal-1'); // echte Events, aber kein calendarStart
    const ohneEvents = runSeed(p, pr, sc, 'cal-1');
    const ohneEventsMitStart = runSeed(p, pr, { ...sc, options: { ...sc.options, calendarStart: '2027-01-01' } }, 'cal-1');
    expect(ohneStart.stateHash).toBe(ohneEvents.stateHash);
    expect(ohneEventsMitStart.stateHash).toBe(ohneEvents.stateHash);
  });

  it.skipIf(!paramsAvailable())('ein aktives Event verändert die Welt (Nachfrage und Polizei wirken)', () => {
    const p0 = loadParams().data;
    const p = { ...p0, calendar_events: { test: { name: 'Test', city: 'muenchen', anchor: 'fixed', from: '01-01', to: '01-03', demand: { kokain: 1.6 }, police: 1.3 } } } as typeof p0;
    const pr = loadProposals().data;
    const sc: Scenario = { id: 'cal', title: 'cal', days: 3, seeds: 1, background: 10, tracked: ['A', 'B'], options: { economyExt: false, npc: true, npcIntensity: 1, safetyNet: false, adr023: true, laundering: true, loanShark: true, calendarStart: '2027-01-01' }, checkpoints: [3] };
    const off = runSeed(p, pr, { ...sc, options: { ...sc.options, calendarStart: undefined } }, 'cal-2');
    const on = runSeed(p, pr, sc, 'cal-2');
    expect(on.stateHash).not.toBe(off.stateHash);
    expect(on.invariantViolations).toEqual([]);
  });

  describe.skipIf(!paramsAvailable())('Heat-Zerfall mit π_eff je Tag (T-133)', () => {
    const opts = { economyExt: false, npc: false, npcIntensity: 0, safetyNet: false, seed: 'heat', days: 3 };
    const heatAfter = (p: ReturnType<typeof loadParams>['data'], calendarStart?: string) => {
      const w = new World(p, loadProposals().data, { ...opts, calendarStart });
      const pl = w.addPlayer('x', 'B', false, 'muenchen');
      pl.heat.set('muenchen', { H: 50, t: 100 });
      w.t = 400;
      return w.heatOf(pl, 'muenchen');
    };

    it('ohne Kalender bitgleich zum Zerfall über das ganze Intervall', () => {
      const p = loadParams().data;
      expect(heatAfter(p)).toBe(heatDecay(p, 50, 'muenchen', 300, p.city.muenchen!.police));
    });

    it('Tick k zerfällt mit π des Tages von k (Event nur am 02.01.)', () => {
      const p0 = loadParams().data;
      const p = { ...p0, calendar_events: { test: { name: 'Test', city: 'muenchen', anchor: 'fixed', from: '01-02', to: '01-02', police: 1.3 } } } as typeof p0;
      const base = p.city.muenchen!.police;
      const pi1 = Math.min(1, base * 1.3);
      // Ticks 101…143 an Tag 0, 144…287 an Tag 1 (Event), 288…400 an Tag 2
      const expected = heatDecay(p, heatDecay(p, heatDecay(p, 50, 'muenchen', 43, base), 'muenchen', 144, pi1), 'muenchen', 113, base);
      const got = heatAfter(p, '2027-01-01');
      expect(got).toBe(expected);
      expect(got).not.toBe(heatDecay(p, 50, 'muenchen', 300, base));
    });
  });
});
