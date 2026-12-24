/**
 * T-802 (a): Marktwissen der Spieler nach fairness.md (ADR-026/027) in der Simulation.
 * Aktiv mit `SimOptions.fairInfo`; ohne die Option bleibt die Welt bitgleich (Bots sehen alle Preise).
 *
 * - Tendenz-Schnappschüsse r = P / P* je Markt alle 6 Ticks (F-FAIR-02), Zustand nach dem Markt-Schritt des Ticks.
 * - Erinnerung je Spieler, Stadt und Ware bei Abfahrt (F-FAIR-03).
 * - Ortskenntnis je Spieler und Stadt aus Handelstagen (F-FAIR-04).
 * - Schätzung des Fernpreises P̂ ([Annahme], SIMULATION_RESULTS §10):
 *     Normalpreis B = Erinnerung, sonst Ruf-Schätzung P_base · Ŵ^ω · q̂^ε (q̂, Ŵ^ω = Mediane je Klasse);
 *     ist die Erinnerung jünger als der gezeigte Tendenz-Stand, gilt P̂ = Erinnerung, sonst P̂ = B · τ
 *     mit τ = Mitte der Tendenzstufe.
 * - Messung Klischee-Treue im laufenden Markt (INV-20 dynamisch): je Klischee Anteil der Stichproben
 *   mit Rang ≤ 6 (billig/spottbillig) bzw. Rang ≥ n − 5 (teuer/sündhaft).
 * Das Clan-Notizbuch (F-FAIR-05) ist nicht modelliert (keine Clans in der Simulation).
 */
import type { Params } from './params.js';
import { fairParams, knowledgeDays, knowledgeLevel, knowledgeTradeDay, type RepClass, reputationClass, trendIndex, trendResolution, trendSnapshotTick, wealthClass, type WealthClass } from './model/knowledge.js';
import { multipliers } from './model/economy.js';

/** Raster der Schnappschüsse (kleinste Periode in knowledge.trend_period_ticks). */
const GRID = 6;

export interface Memory {
  P: number;
  t: number;
}
export interface Knowledge {
  D: number;
  L: number | null;
  day: number;
  turnover: number;
}
/** Herkunft einer Fernpreis-Schätzung (für die Messung der Planbarkeit) */
export type EstSource = 'memory' | 'memory+trend' | 'reputation+trend' | 'reputation' | 'local';

export interface FairPlayer {
  memory: Map<string, Memory>;
  know: Map<string, Knowledge>;
}

export interface MarketLike {
  key: string;
  city: string;
  good: string;
  pStar: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n === 0 ? 1 : n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
};

/** Vertreter einer Tendenzstufe: innere Stufen Intervallmitte, äußere Grenze ∓ halbe innere Breite. */
export function stepRepresentatives(bounds: number[]): number[] {
  const inner = bounds.length > 1 ? bounds[1]! - bounds[0]! : 0.1;
  const out = [bounds[0]! - inner / 2];
  for (let i = 0; i + 1 < bounds.length; i++) out.push((bounds[i]! + bounds[i + 1]!) / 2);
  out.push(bounds.at(-1)! + inner / 2);
  return out;
}

export class FairWorld {
  private readonly snaps = new Map<number, Float64Array>();
  private readonly index = new Map<string, number>();
  private readonly qRep = new Map<RepClass | 'none', number>();
  private readonly wRep = new Map<NonNullable<WealthClass> | 'none', number>();
  readonly rep3: number[];
  readonly rep5: number[];
  readonly minTurnover: number;
  /** F-FAIR-04: Tagesumsätze je Spieler, Stadt und Tag mit Handel (ct), für die Farm-Frage */
  readonly dayTurnovers: number[] = [];
  /** Klischee-Treue: key → [Treffer, Stichproben] */
  readonly fidelity = new Map<string, { cls: RepClass; hit: number; n: number }>();

  constructor(
    private readonly p: Params,
    private readonly marketList: readonly MarketLike[],
    private readonly priceOf: (key: string) => number,
    minTurnoverOverride?: number,
    private readonly trendFromZero = false,
  ) {
    marketList.forEach((m, i) => this.index.set(m.key, i));
    const K = fairParams(p).knowledge;
    this.minTurnover = minTurnoverOverride ?? K.min_daily_turnover;
    const T = fairParams(p).trend;
    this.rep3 = stepRepresentatives(T.steps3);
    this.rep5 = stepRepresentatives(T.steps5);
    // „Intuition“ eines erfahrenen Spielers: Mediane der echten q und W^ω je Klasse über alle Erdmärkte
    const qs = new Map<RepClass | 'none', number[]>();
    const ws = new Map<NonNullable<WealthClass> | 'none', number[]>();
    const omega = p.economy.wealth_price_exponent;
    for (const m of marketList) {
      const mm = multipliers(p, m.city, m.good);
      if (!mm) continue;
      const cls = this.repClass(m.city, m.good) ?? 'none';
      (qs.get(cls) ?? qs.set(cls, []).get(cls)!).push(mm[1] / mm[0]);
      if (cls !== 'none' && cls !== 'ecke') this.fidelity.set(m.key, { cls, hit: 0, n: 0 });
    }
    for (const c of new Set(marketList.map((m) => m.city))) {
      const wc = wealthClass(p, c) ?? 'none';
      (ws.get(wc) ?? ws.set(wc, []).get(wc)!).push(p.city[c]!.wealth ** omega);
    }
    for (const [k, v] of qs) this.qRep.set(k, median(v));
    for (const [k, v] of ws) this.wRep.set(k, median(v));
  }

  /** F-FAIR-01: Klischee nur für Erdwaren (Weltraumwaren am Raumhafen haben keinen Ruf). */
  repClass(city: string, good: string): RepClass | null {
    return this.p.goods[good]!.realm === 'earth' ? reputationClass(this.p, city, good) : null;
  }

  newPlayer(): FairPlayer {
    return { memory: new Map(), know: new Map() };
  }

  /** Nach dem Markt-Schritt eines Ticks: Schnappschuss (alle 6 Ticks) und Klischee-Treue. */
  afterMarkets(t: number): void {
    if (t % GRID !== 0) return;
    const r = new Float64Array(this.marketList.length);
    this.marketList.forEach((m, i) => (r[i] = this.priceOf(m.key) / m.pStar));
    this.snaps.set(t, r);
    this.snaps.delete(t - 12 * GRID - GRID * 2);
    this.measureFidelity();
  }

  private measureFidelity(): void {
    const byGood = new Map<string, Array<[string, number]>>();
    for (const m of this.marketList) (byGood.get(m.good) ?? byGood.set(m.good, []).get(m.good)!).push([m.key, this.priceOf(m.key)]);
    for (const list of byGood.values()) {
      list.sort((a, b) => a[1] - b[1]);
      const n = list.length;
      list.forEach(([key], i) => {
        const f = this.fidelity.get(key);
        if (!f) return;
        const rank = i + 1;
        f.n += 1;
        if (f.cls === 'billig' || f.cls === 'spottbillig' ? rank <= 6 : rank >= n - 5) f.hit += 1;
      });
    }
  }

  level(fp: FairPlayer, city: string, day: number): number {
    const k = fp.know.get(city);
    return k ? knowledgeLevel(this.p, knowledgeDays(this.p, k.D, k.L, day)) : 0;
  }

  /** F-FAIR-04: Umsatz (Kauf + Verkauf) in der Stadt am Spieltag `day`. */
  onTrade(fp: FairPlayer, city: string, day: number, amount: number): void {
    let k = fp.know.get(city);
    if (!k) fp.know.set(city, (k = { D: 0, L: null, day, turnover: 0 }));
    if (k.day !== day) {
      if (k.turnover > 0) this.dayTurnovers.push(k.turnover);
      k.day = day;
      k.turnover = 0;
    }
    k.turnover += amount;
    [k.D, k.L] = knowledgeTradeDay(this.p, k.D, k.L, day, k.turnover, this.minTurnover);
  }

  /** T-802 Hebel (a): „Bekannt“ in der Startstadt, einmalige Erinnerung an Startstadt und Nachbarn (Tipp vom Vorgänger). */
  startKnowledge(fp: FairPlayer, start: string, near: readonly string[], day: number, t: number, keysOf: (c: string) => string[]): void {
    const K = fairParams(this.p).knowledge;
    fp.know.set(start, { D: K.levels[1] ?? 3, L: day, day, turnover: 0 });
    for (const c of [start, ...near]) for (const key of keysOf(c)) fp.memory.set(key, { P: this.priceOf(key), t });
  }

  /**
   * T-802 Hebel (c): Einsteiger-Hinweis auf eine Klischee-Route ab der Startstadt bzw. in die nächste Klischee-Quelle:
   * Route (Quelle „billig/spottbillig“, Ziel „teuer/sündhaft“) mit dem größten Normalpreis-Abstand je Einheit abzüglich
   * Bahnkosten für 20 Einheiten; der Spieler kennt danach beide Normalpreise (P*). [Annahme] Umfang des Hinweises.
   */
  hint(fp: FairPlayer, start: string, cities: readonly string[], t: number, fare: (a: string, b: string) => number): void {
    let best: { src: string; dst: string; v: number } | null = null;
    const pStar = new Map(this.marketList.map((m) => [m.key, m.pStar]));
    for (const m of this.marketList) {
      if (!['billig', 'spottbillig'].includes(this.repClass(m.city, m.good) ?? '')) continue;
      for (const c of cities) {
        if (!['teuer', 'suendhaft'].includes(this.repClass(c, m.good) ?? '')) continue;
        const dst = `${c}/${m.good}`;
        const v = 20 * (pStar.get(dst)! - m.pStar) - fare(m.city, c) - (m.city === start ? 0 : fare(start, m.city));
        if (!best || v > best.v) best = { src: m.key, dst, v };
      }
    }
    if (!best) return;
    for (const key of [best.src, best.dst]) if (!fp.memory.has(key)) fp.memory.set(key, { P: pStar.get(key)!, t });
  }

  /** T-802: Veteran – höchste Ortskenntnis in allen Städten und Erinnerung an alle Märkte. */
  makeVeteran(fp: FairPlayer, cities: readonly string[], day: number, t: number, keys: Iterable<string>): void {
    const D = fairParams(this.p).knowledge.max_days;
    for (const c of cities) fp.know.set(c, { D, L: day, day, turnover: 0 });
    for (const key of keys) fp.memory.set(key, { P: this.priceOf(key), t });
  }

  /** Laufende Tagesumsätze abschließen (Laufende). */
  finish(players: Iterable<FairPlayer>): void {
    for (const fp of players) for (const k of fp.know.values()) if (k.turnover > 0) this.dayTurnovers.push(k.turnover);
  }

  /** F-FAIR-03: Erinnerung an alle Waren der Abfahrtsstadt. */
  onDepart(fp: FairPlayer, city: string, t: number, keys: Iterable<string>): void {
    for (const key of keys) fp.memory.set(key, { P: this.priceOf(key), t });
    void city;
  }

  /** Ruf-Schätzung des Normalpreises (ohne Besuch). */
  reputationPrice(city: string, good: string): number {
    const cls = this.repClass(city, good) ?? 'none';
    const q = this.qRep.get(cls) ?? 1;
    const w = this.wRep.get(wealthClass(this.p, city) ?? 'none') ?? 1;
    return this.p.goods[good]!.base_price * w * q ** this.p.economy.elasticity;
  }

  /** Geschätzter Referenzpreis P̂ einer Fernstadt und seine Quelle. */
  estimate(fp: FairPlayer, city: string, good: string, t: number, tpd: number): { P: number; src: EstSource; level: number } {
    const key = `${city}/${good}`;
    const level = this.level(fp, city, Math.floor(t / tpd));
    const { steps, period } = trendResolution(this.p, level);
    const s = trendSnapshotTick(t, period) ?? (this.trendFromZero ? 0 : null);
    const mem = fp.memory.get(key);
    if (mem && (s === null || mem.t >= s)) return { P: mem.P, src: 'memory', level };
    const B = mem ? mem.P : this.reputationPrice(city, good);
    const snap = s === null ? undefined : this.snaps.get(s);
    if (!snap) return { P: B, src: mem ? 'memory' : 'reputation', level };
    const r = snap[this.index.get(key)!]!;
    const tau = (steps === 3 ? this.rep3 : this.rep5)[trendIndex(this.p, r, steps)]!;
    return { P: B * tau, src: mem ? 'memory+trend' : 'reputation+trend', level };
  }
}
