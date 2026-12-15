import { calendarEvents, easterSunday, occurrence } from './calendar';
import { CALENDAR_EVENTS } from './data';

const seed = (key: string) => CALENDAR_EVENTS.find((e) => e.key === key)!;

describe('Mock-Kalender (T-131/T-132)', () => {
  it('berechnet Ostersonntag', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2024)).toBe('2024-03-31');
  });

  it('löst Osterversatz und Jahreswechsel auf', () => {
    expect(occurrence(seed('karneval_der_kulturen'), 2026)).toEqual({ from: '2026-05-23', to: '2026-05-25' });
    expect(occurrence(seed('silvester_berlin'), 2026)).toEqual({ from: '2026-12-30', to: '2027-01-01' });
  });

  it('liefert laufende Events zuerst, dann kommende nach Datum, im Vertragsformat', () => {
    const r = calendarEvents('2027-01-01', 30);
    expect(r.today).toBe('2027-01-01');
    const first = r.events[0]!;
    expect(first.active).toBe(true);
    expect(first.to).toBe('2027-01-01');
    expect(first.city).toMatchObject({ slug: expect.any(String), name: expect.any(String) });
    const upcoming = r.events.filter((e) => !e.active);
    expect(upcoming.map((e) => e.from)).toEqual([...upcoming.map((e) => e.from)].sort());
    expect(r.events.every((e) => Array.isArray(e.demandGoods) && typeof e.morePolice === 'boolean')).toBe(
      true,
    );
  });

  it('filtert nach Stadt und begrenzt auf days', () => {
    const berlin = calendarEvents('2026-12-15', 30, 'berlin');
    expect(berlin.events.map((e) => e.key)).toEqual(['silvester_berlin']);
    expect(berlin.events[0]).toMatchObject({ active: false, morePolice: true });
    expect(calendarEvents('2026-12-15', 10, 'berlin').events).toEqual([]);
  });
});
