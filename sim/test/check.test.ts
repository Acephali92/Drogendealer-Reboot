/**
 * balance-check (T-503): Bewertungslogik ohne Simulationslauf.
 */
import { describe, expect, it } from 'vitest';
import { checkMarkdown, evaluateChecks, TARGETS } from '../src/check.js';
import { EXPERIMENTS } from '../src/scenarios.js';
import type { Summary } from '../src/report.js';

function summary(over: { violations?: number; lossA?: number; lossB?: number; pMin?: number; pMax?: number; trapB?: number } = {}): Summary {
  return {
    scenario: EXPERIMENTS['t120-final']!.scenario,
    seeds: ['s-1', 's-2'],
    paramsSha256: 'abcdef0123456789',
    invariantViolations: over.violations ?? 0,
    allPlayers: {
      A: { n: 10, lossShare: over.lossA ?? 0.04, lossShareExDebtTrap: over.lossA ?? 0.04, debtTrapShare: 0 },
      B: { n: 10, lossShare: (over.lossB ?? 0.05) + (over.trapB ?? 0), lossShareExDebtTrap: over.lossB ?? 0.05, debtTrapShare: over.trapB ?? 0 },
    },
    market: { priceRatioMin: over.pMin ?? 0.97, priceRatioMax: over.pMax ?? 1.04 },
  } as unknown as Summary;
}

describe('balance-check', () => {
  it('jedes Ziel hat eine Quelle und mindestens eine Grenze', () => {
    for (const t of TARGETS) {
      expect(t.source.length, t.id).toBeGreaterThan(0);
      expect(t.min !== undefined || t.max !== undefined, t.id).toBe(true);
    }
  });

  it('besteht mit Werten im Zielbereich', () => {
    const r = evaluateChecks(summary());
    expect(r.every((c) => c.ok)).toBe(true);
    expect(checkMarkdown(summary(), r)).toContain('✅ bestanden');
  });

  it('meldet jede Verletzung einzeln', () => {
    const r = evaluateChecks(summary({ violations: 1, lossB: 0.11, pMax: 1.2 }));
    expect(r.filter((c) => !c.ok).map((c) => c.id).sort()).toEqual(['invariants', 'loss-B', 'price-max']);
    expect(checkMarkdown(summary(), r)).toContain('❌ 3 Ziel(e) verletzt');
  });

  it('Grenzwerte selbst sind erlaubt (≤ / ≥)', () => {
    expect(evaluateChecks(summary({ lossA: 0.1, lossB: 0.1, pMin: 0.85, pMax: 1.15 })).every((c) => c.ok)).toBe(true);
  });

  it('Spieler in der Schuldenfalle (B-14) zählen nicht gegen das Ziel (PO 2026-12-12), stehen aber im Bericht', () => {
    const s = summary({ lossB: 0.08, trapB: 0.05 });
    expect(evaluateChecks(s).find((c) => c.id === 'loss-B')!.ok).toBe(true);
    expect(checkMarkdown(s, evaluateChecks(s))).toContain('B 13.0 % unter Startkapital, davon 5.0 % in der Schuldenfalle');
  });

  it('fehlende Kennzahl gilt als Verletzung', () => {
    const s = summary();
    delete (s.allPlayers as Record<string, unknown>).B;
    expect(evaluateChecks(s).find((c) => c.id === 'loss-B')!.ok).toBe(false);
  });
});
