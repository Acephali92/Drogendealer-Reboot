/**
 * Marktwissen (fairness.md F-FAIR-01 … 04, ADR-026/027, T-802).
 * [Sim-eigen bis T-803] Die Domain hat diese Funktionen noch nicht; Nachbau nach verify.py
 * (Abschnitt „Fairness und Marktwissen“), abgesichert durch die Golden-Tests EX-FAIR-01 … 03.
 * Sobald backend/src/domain sie anbietet, wird dieses Modul Adapter (ADR-012, wie T-131/T-133).
 *
 * Tage zählt die Simulation als Spieltag-Index (⌊t / ticks_per_day⌋) statt als Berlin-Datum.
 */
import type { Params } from '../params.js';
import { multipliers } from './economy.js';

export type RepClass = 'ecke' | 'spottbillig' | 'billig' | 'teuer' | 'suendhaft';
export const REP_CLASSES: readonly RepClass[] = ['ecke', 'spottbillig', 'billig', 'teuer', 'suendhaft'];

interface FairParams {
  reputation: {
    ecke_min: number;
    spottbillig_max_q: number;
    billig_max_q: number;
    teuer_min_q: number;
    suendhaft_min_q: number;
    wealth_expensive_min: number;
    wealth_cheap_max: number;
    phrases: Record<RepClass | 'wealth_expensive' | 'wealth_cheap', string>;
  };
  trend: { steps3: number[]; labels3: string[]; steps5: number[]; labels5: string[] };
  knowledge: {
    min_daily_turnover: number;
    max_days: number;
    decay_grace_days: number;
    levels: number[];
    level_names: string[];
    trend_steps: number[];
    trend_period_ticks: number[];
  };
}

/** Abschnitte [reputation], [trend], [knowledge] (fehlen sie, gibt es kein Marktwissen-Modell). */
export function fairParams(p: Params): FairParams {
  const f = p as unknown as Partial<FairParams>;
  if (!f.reputation || !f.trend || !f.knowledge) throw new Error('parameters.toml: [reputation], [trend] oder [knowledge] fehlt (F-FAIR, T-801)');
  return f as FairParams;
}

/** F-FAIR-01: Klischee-Klasse einer Ware in einer Stadt aus q = m_d / m_s (null = kein Klischee oder kein Markt). */
export function reputationClass(p: Params, city: string, good: string): RepClass | null {
  const m = multipliers(p, city, good);
  if (!m) return null;
  const [ms, md] = m;
  const R = fairParams(p).reputation;
  const q = md / ms;
  if (ms >= R.ecke_min && md >= R.ecke_min) return 'ecke';
  if (q <= R.spottbillig_max_q) return 'spottbillig';
  if (q <= R.billig_max_q) return 'billig';
  if (q >= R.suendhaft_min_q) return 'suendhaft';
  if (q >= R.teuer_min_q) return 'teuer';
  return null;
}

export type WealthClass = 'expensive' | 'cheap' | null;

/** F-FAIR-01: Wohlstandszeile („Teures Pflaster“ / „Billiges Pflaster“). */
export function wealthClass(p: Params, city: string): WealthClass {
  const R = fairParams(p).reputation;
  const w = p.city[city]!.wealth;
  if (w >= R.wealth_expensive_min) return 'expensive';
  if (w <= R.wealth_cheap_max) return 'cheap';
  return null;
}

const joinNames = (names: string[]) => (names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} und ${names.at(-1)}`);

/** F-FAIR-01: Ruf als Textzeilen (Klassen in fester Reihenfolge, Wohlstandszeile, Stadtsatz). */
export function reputation(p: Params, city: string): string[] {
  const R = fairParams(p).reputation;
  const earth = Object.keys(p.goods).filter((g) => p.goods[g]!.realm === 'earth');
  const out: string[] = [];
  for (const cls of REP_CLASSES) {
    const names = earth.filter((g) => reputationClass(p, city, g) === cls).map((g) => p.goods[g]!.name);
    if (names.length) out.push(R.phrases[cls].replace('{waren}', joinNames(names)));
  }
  const wc = wealthClass(p, city);
  if (wc === 'expensive') out.push(R.phrases.wealth_expensive);
  else if (wc === 'cheap') out.push(R.phrases.wealth_cheap);
  const sentence = (p.city[city] as { reputation?: string }).reputation;
  if (sentence) out.push(sentence);
  return out;
}

/** F-FAIR-02: Index der Tendenzstufe (0 … steps − 1) aus r = P / P*; Grenzen halboffen [a, b). */
export function trendIndex(p: Params, r: number, steps: 3 | 5): number {
  const T = fairParams(p).trend;
  return (steps === 3 ? T.steps3 : T.steps5).filter((b) => r >= b).length;
}

/** F-FAIR-02: Text der Tendenzstufe. */
export function trendLabel(p: Params, r: number, steps: 3 | 5): string {
  const T = fairParams(p).trend;
  return (steps === 3 ? T.labels3 : T.labels5)[trendIndex(p, r, steps)]!;
}

/** F-FAIR-02: Tick des gezeigten Schnappschusses (Zustand nach diesem Tick), Alter p … 2p − 1; null = noch keiner. */
export function trendSnapshotTick(t: number, period: number): number | null {
  const s = (Math.floor(t / period) - 1) * period;
  return s >= 0 ? s : null;
}

/** F-FAIR-04: wirksame Handelstage am Tag `day` (Verfall nach decay_grace_days). */
export function knowledgeDays(p: Params, D: number, lastDay: number | null, day: number): number {
  if (lastDay === null) return 0;
  return Math.max(0, D - Math.max(0, day - lastDay - fairParams(p).knowledge.decay_grace_days));
}

/** F-FAIR-04: Tagesumsatz ≥ min_daily_turnover zählt einmal pro Tag; liefert [D, letzter Handelstag]. */
export function knowledgeTradeDay(p: Params, D: number, lastDay: number | null, day: number, turnover: number, minTurnover?: number): [number, number | null] {
  const K = fairParams(p).knowledge;
  if (turnover < (minTurnover ?? K.min_daily_turnover) || lastDay === day) return [D, lastDay];
  return [Math.min(K.max_days, knowledgeDays(p, D, lastDay, day) + 1), day];
}

/** F-FAIR-04: Stufe 0 … n − 1 (Fremd, Bekannt, Stammkunde, Einheimisch). */
export function knowledgeLevel(p: Params, days: number): number {
  return fairParams(p).knowledge.levels.filter((b) => days >= b).length - 1;
}

/** F-FAIR-04: Tendenz (Stufenzahl, Periode in Ticks) einer Ortskenntnis-Stufe. */
export function trendResolution(p: Params, level: number): { steps: 3 | 5; period: number } {
  const K = fairParams(p).knowledge;
  return { steps: K.trend_steps[level] as 3 | 5, period: K.trend_period_ticks[level]! };
}
