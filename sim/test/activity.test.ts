/**
 * T-802 (b): Aktivitätsmuster (Bot X/Y, Dauerspieler H, Schichtarbeiter S).
 */
import { describe, expect, it } from 'vitest';
import { uniform } from '../src/rng.js';
import { patternSessions } from '../src/world.js';

const hours = (iv: Array<[number, number]>) => iv.reduce((a, [x, y]) => a + (y - x), 0) / 6;

describe('Aktivitätsmuster (T-802 b)', () => {
  const days = Array.from({ length: 28 }, (_, d) => d);
  const of = (pat: 'always' | 'sleep' | 'heavy' | 'shift', d: number) => patternSessions(pat, d, 144, (k) => uniform('act', d, `pattern/${pat}`, k));

  it('Intervalle liegen im Tag, sind sortiert und überlappen nicht', () => {
    for (const pat of ['always', 'sleep', 'heavy', 'shift'] as const)
      for (const d of days) {
        const iv = of(pat, d);
        let last = d * 144;
        for (const [a, b] of iv) {
          expect(a).toBeGreaterThanOrEqual(last);
          expect(b).toBeGreaterThan(a);
          expect(b).toBeLessThanOrEqual((d + 1) * 144);
          last = b;
        }
      }
  });

  it('Online-Stunden je Tag entsprechen dem Muster', () => {
    for (const d of days) {
      expect(hours(of('always', d))).toBe(24);
      const y = hours(of('sleep', d));
      expect(y).toBeGreaterThan(14.9);
      expect(y).toBeLessThan(20.1);
      const hv = hours(of('heavy', d));
      if (d % 7 >= 5) expect(hv).toBeGreaterThan(11);
      else expect(hv).toBeLessThanOrEqual(6);
    }
  });
});
