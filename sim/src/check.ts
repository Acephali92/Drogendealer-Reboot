/**
 * Nächtlicher balance-check (ADR-012, T-503): prüft die Kennzahlen eines Laufs gegen beschlossene
 * Ziele. Nur Ziele mit Quelle; offene oder nur dokumentierte Befunde (z. B. B-2, B-14) haben bewusst
 * keine Grenze.
 */
import type { Summary } from './report.js';

export interface CheckTarget {
  id: string;
  /** Beschreibung + Quelle der Vorgabe */
  title: string;
  source: string;
  value: (s: Summary) => number;
  min?: number;
  max?: number;
}

export interface CheckResult {
  id: string;
  title: string;
  source: string;
  value: number;
  min?: number;
  max?: number;
  ok: boolean;
}

/** Szenario, das der balance-check rechnet (T-120-Endstand auf main, NPC-Händler k = 1, 90 Tage). */
export const CHECK_SCENARIO = 't120-final';
export const CHECK_SEEDS = 24;

/** B-14 ausgenommen (PO 2026-12-12): Spieler in der Schuldenfalle zählen nicht, sie können neu starten. */
const lossShare = (id: string) => (s: Summary) => s.allPlayers[id]?.lossShareExDebtTrap ?? s.allPlayers[id]?.lossShare ?? Number.NaN;

export const TARGETS: CheckTarget[] = [
  { id: 'invariants', title: 'Invariantenverletzungen (I-1 … I-5)', source: 'GAME_BALANCING §8', value: (s) => s.invariantViolations, max: 0 },
  { id: 'loss-B', title: 'Durchschnittsspieler B unter Startkapital nach 90 Tagen (ohne Schuldenfalle)', source: 'ADR-023 (Ziel ≤ 10 %); B-14 ausgenommen (PO 2026-12-12)', value: lossShare('B'), max: 0.1 },
  { id: 'loss-A', title: 'Vorsichtige Spieler A unter Startkapital nach 90 Tagen (ohne Schuldenfalle)', source: 'B-11 (Ziel ≤ 10 %); B-14 ausgenommen (PO 2026-12-12)', value: lossShare('A'), max: 0.1 },
  { id: 'price-min', title: 'Preisniveau P/P*, niedrigstes Tagesmittel', source: 'GAME_ECONOMY ECO-T7 [0,85; 1,15]', value: (s) => s.market.priceRatioMin, min: 0.85 },
  { id: 'price-max', title: 'Preisniveau P/P*, höchstes Tagesmittel', source: 'GAME_ECONOMY ECO-T7 [0,85; 1,15]', value: (s) => s.market.priceRatioMax, max: 1.15 },
];

export function evaluateChecks(s: Summary, targets: CheckTarget[] = TARGETS): CheckResult[] {
  return targets.map((t) => {
    const value = t.value(s);
    const ok = Number.isFinite(value) && (t.min === undefined || value >= t.min) && (t.max === undefined || value <= t.max);
    return { id: t.id, title: t.title, source: t.source, value, min: t.min, max: t.max, ok };
  });
}

function fmtValue(id: string, v: number): string {
  if (!Number.isFinite(v)) return 'fehlt';
  return id.startsWith('loss-') ? `${(v * 100).toFixed(1)} %` : String(v);
}

function fmtLimit(r: CheckResult): string {
  const f = (v: number) => (r.id.startsWith('loss-') ? `${Math.round(v * 100)} %` : String(v));
  if (r.min !== undefined && r.max !== undefined) return `${f(r.min)} … ${f(r.max)}`;
  if (r.max !== undefined) return `≤ ${f(r.max)}`;
  return `≥ ${f(r.min!)}`;
}

export function checkMarkdown(s: Summary, results: CheckResult[]): string {
  const failed = results.filter((r) => !r.ok).length;
  const L = [
    `## balance-check: ${failed === 0 ? '✅ bestanden' : `❌ ${failed} Ziel(e) verletzt`}`,
    '',
    `Szenario \`${s.scenario.id}\`, ${s.scenario.days} Tage × ${s.seeds.length} Seeds, Parameter SHA-256 \`${s.paramsSha256.slice(0, 12)}…\`.`,
    '',
    '| Prüfung | Wert | Ziel | Quelle | Ergebnis |',
    '|---|---:|---|---|---|',
    ...results.map((r) => `| ${r.title} | ${fmtValue(r.id, r.value)} | ${fmtLimit(r)} | ${r.source} | ${r.ok ? '✅' : '❌'} |`),
    '',
    'Info ohne Grenze (Rohwerte inkl. Schuldenfalle B-14): ' +
      ['A', 'B']
        .map((id) => {
          const a = s.allPlayers[id];
          return a ? `${id} ${(a.lossShare * 100).toFixed(1)} % unter Startkapital, davon ${((a.debtTrapShare ?? 0) * 100).toFixed(1)} % in der Schuldenfalle` : `${id} –`;
        })
        .join('; ') +
      '.',
    '',
  ];
  return L.join('\n');
}
