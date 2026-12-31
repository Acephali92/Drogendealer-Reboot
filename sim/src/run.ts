/**
 * Szenario-Läufe und Kennzahlen (MARKET_SIMULATION.md §5–6).
 */
import { backgroundProfiles, type ProfileId } from './bots/profiles.js';
import type { Params, Proposals } from './params.js';
import { markets, targetStock } from './model/economy.js';
import { handoverUpdate, npcRouteFlow } from './model/npc.js';
import { uniform } from './rng.js';
import { FAUCETS, type Ledger, SINKS, type SimOptions, World } from './world.js';

export interface Scenario {
  id: string;
  title: string;
  days: number;
  seeds: number;
  background: number;
  tracked: ProfileId[];
  options: Omit<SimOptions, 'seed' | 'days'>;
  /** Kennzeichnet beobachtete Tage für Zeitreihen */
  checkpoints: number[];
  /** Zustrom: Hintergrundspieler wachsen linear von background auf growthTo bis zum letzten Tag */
  growthTo?: number;
  /**
   * Seeds `<seedPrefix>-1 … -n` statt `<id>-…`: gleiche Seeds wie ein anderes Szenario
   * (gepaarter Vergleich, gemeinsame Zufallszahlen) – Unterschiede stammen dann nur aus der Änderung.
   */
  seedPrefix?: string;
  /** Startstädte, aus denen die Bots zufällig ziehen (Standard: alle Erdstädte) – für Diagnosen zur Startstadt */
  startCities?: string[];
  /** F-NPC-04: k täglich aus den Kennzahlen nachführen (setzt options.npc voraus) */
  handover?: boolean;
}

export interface HandoverDay {
  day: number;
  players: number;
  k: number;
  met: boolean;
  routeCompetition: number;
  marketActivity: number;
  peakOnline: number;
}

export interface PlayerResult {
  profile: ProfileId;
  nw: number[];
  /** T-802 (b): Ranglistenplatz nach Vermögen unter allen Spielern an den Checkpoint-Tagen (1 = vorn) */
  rankAt: Record<string, number>;
  /** T-802 (b): Aktionsticks (nur mit activityLog) */
  actions?: number[];
  ledger: Ledger;
  trips: number;
  busts: number;
  bribesOk: number;
  confiscatedCt: number;
  avgMargin: number;
  milestones: Record<string, number>;
  levelHandel: number;
  levelSchmuggel: number;
  stuckDays: number;
  recoveries: number;
  vehicle: string | null;
  /** ADR-023 */
  bankEnd: number;
  washedCt: number;
  confiscatedCashCt: number;
  confiscatedGoodsCt: number;
  loans: number;
  loanOpenEnd: number;
  papersHits: number;
  levelFinanzen: number;
}

/**
 * Diagnose B-13: dauerhafter Absturz unter das Startkapital (bis Laufende nicht mehr darüber).
 * Ursache „Kontrolle“, wenn am Absturztag oder am Vortag eine Beschlagnahme stattfand.
 */
export interface CrashInfo {
  /** Tag, ab dem das Nettovermögen dauerhaft unter dem Startkapital liegt; null = am Ende darüber */
  day: number | null;
  byControl: boolean;
  /** jemals (an einem Tagesende) unter dem Startkapital */
  everBelow: boolean;
  /** größter Einzelverlust durch Beschlagnahme als Anteil des Nettovermögens davor */
  maxBustShare: number;
  maxBustVehicle: string | null;
  /** Nettovermögen am Tag vor dem Absturz (€), null ohne Absturz */
  nwBeforeCrashEur: number | null;
  nwFinalEur: number;
  /** Stadt am Laufende (Diagnose: wo bleiben Abgestürzte hängen?) */
  cityEnd: string;
  stuckDays: number;
}

export interface SeedResult {
  seed: string;
  tracked: PlayerResult[];
  population: {
    nwFinal: number[];
    profiles: ProfileId[];
    stuckDays: number[];
    loans: number[];
    busts: number[];
    confiscations: number[];
    /** offene Kredithai-Schuld am Laufende in ct (B-14 Schuldenfalle) */
    debtEnd: number[];
    /** Diagnose B-13 (je Spieler) */
    crash: CrashInfo[];
  };
  market: {
    /** je Tag: Mittel P/P* über alle Märkte, Anteil knapper Markt-Ticks */
    dailyPriceRatio: number[];
    dailyScarce: number[];
    dailyVolumeCt: number[];
    /** je Markt über den ganzen Lauf */
    perMarket: Record<string, { priceRatio: number; scarce: number; volumeCt: number }>;
  };
  moneySupply: number[];
  handover: HandoverDay[];
  ledger: Ledger;
  events: number;
  invariantViolations: string[];
  stateHash: string;
  /** T-802: realisierter ÷ erwarteter Erlös je Handelsfahrt nach `<Quelle>/<Ortskenntnis-Stufe>` */
  plan: Record<string, number[]>;
  /** T-802 (nur mit fairInfo) */
  fair?: {
    fidelity: Record<string, { cls: string; hit: number; n: number }>;
    dayTurnoverCt: number[];
    /** je Spieler: Profil, höchste Ortskenntnis-Stufe, Städte ab Stufe 1 (Bekannt) */
    knowledge: Array<{ profile: string; maxLevel: number; known: number }>;
  };
  /** F-TRV-07 (nur mit fareDodgeQ): Schwarzfahrten und davon erwischt */
  fareDodge?: { trips: number; caught: number };
}

export function runSeed(p: Params, pr: Proposals, sc: Scenario, seed: string): SeedResult {
  const w = new World(p, pr, { ...sc.options, seed, days: sc.days });
  const cities = w.cities;
  // Startstadt (T-125: freie Wahl unter allen Erdstädten); Bots ziehen zufällig, optional nur aus `startCities`
  const starts = sc.startCities?.length ? sc.startCities : cities;
  const startCity = (i: number) => starts[Math.floor(uniform(seed, 0, `start/${i}`) * starts.length)]!;
  const bg = backgroundProfiles(sc.background);
  bg.forEach((prof, i) => w.addPlayer(`bg${i}`, prof, false, startCity(i)));
  const tracked = sc.tracked.map((prof, i) => w.addPlayer(`tr${prof}${i}`, prof, true, startCity(1000 + i)));
  const nwSeries = tracked.map(() => [] as number[]);
  const rankAt = tracked.map(() => ({}) as Record<string, number>);
  const dailyPriceRatio: number[] = [];
  const dailyScarce: number[] = [];
  const dailyVolumeCt: number[] = [];
  const perMarket: Record<string, { priceRatio: number; scarce: number; volumeCt: number }> = {};
  const moneySupply: number[] = [];
  const total = sc.days * w.tpd;
  const handover: HandoverDay[] = [];
  const n = (p as { npc?: Record<string, number> }).npc;
  const topRoutes = sc.handover ? topNpcRoutes(p, n?.handover_top_routes ?? 10) : [];
  let met = 0;
  let miss = 0;
  let peak = 0;
  let bgCount = sc.background;
  const start = p.player.start_cash_black + p.player.start_cash_white;
  const lastAbove = new Map<string, number>();
  const everBelow = new Set<string>();
  const nwPrevDay = new Map<string, number[]>();
  for (let t = 0; t < total; t++) {
    w.tick();
    peak = Math.max(peak, w.onlineNow);
    if ((t + 1) % w.tpd === 0) {
      const dayNo = (t + 1) / w.tpd;
      if (sc.growthTo !== undefined) {
        const want = Math.round(sc.background + ((sc.growthTo - sc.background) * dayNo) / sc.days);
        const profs = backgroundProfiles(want);
        for (; bgCount < want; bgCount++) w.addPlayer(`bg${bgCount}`, profs[bgCount]!, false, startCity(bgCount));
      }
      if (sc.handover && n) {
        const m = w.handoverMetrics(topRoutes, peak);
        // Ziel-Verfügbarkeit (PvP) ist nicht simuliert → [Annahme] erfüllt
        const ok = m.routeCompetition >= n.handover_route_competition! && m.marketActivity >= n.handover_market_activity! && m.peakOnline >= n.handover_min_peak_online!;
        if (ok) {
          met++;
          miss = 0;
        } else {
          miss++;
          met = 0;
        }
        const k = handoverUpdate(p, w.o.npcIntensity, met, miss);
        (w.o as { npcIntensity: number }).npcIntensity = k;
        handover.push({ day: dayNo, players: w.players.length, k, met: ok, ...m });
      }
      peak = 0;
      for (const pl of w.players) {
        const nw = w.networth(pl);
        if (nw >= start) lastAbove.set(pl.id, dayNo);
        else everBelow.add(pl.id);
        const hist = nwPrevDay.get(pl.id) ?? [];
        hist.push(nw);
        nwPrevDay.set(pl.id, hist);
      }
      tracked.forEach((pl, i) => nwSeries[i]!.push(w.networth(pl)));
      if (sc.checkpoints.includes(dayNo)) {
        const all = w.players.map((q) => w.networth(q));
        tracked.forEach((pl, i) => {
          const v = w.networth(pl);
          rankAt[i]![`Tag ${dayNo}`] = 1 + all.filter((x) => x > v).length;
        });
      }
      const day = w.takeDayMarketStats();
      dailyPriceRatio.push(mean(day.map((d) => d.priceRatio)));
      dailyScarce.push(mean(day.map((d) => d.scarceShare)));
      dailyVolumeCt.push(day.reduce((a, d) => a + d.volumeCt, 0));
      for (const d of day) {
        const acc = (perMarket[d.key] ??= { priceRatio: 0, scarce: 0, volumeCt: 0 });
        acc.priceRatio += d.priceRatio / sc.days;
        acc.scarce += d.scarceShare / sc.days;
        acc.volumeCt += d.volumeCt;
      }
      moneySupply.push(w.moneySupply());
    }
  }
  const hashInput = JSON.stringify([...w.markets.values()].map((m) => [m.key, m.S.toFixed(6), m.x.toFixed(9)]).concat(w.players.map((pl) => [pl.id, pl.cash, pl.debt] as never)));
  return {
    seed,
    tracked: tracked.map((pl, i) => ({
      profile: pl.profile.id,
      nw: nwSeries[i]!,
      rankAt: rankAt[i]!,
      actions: pl.actions,
      ledger: pl.ledger,
      trips: pl.trips,
      busts: pl.busts,
      bribesOk: pl.bribesOk,
      confiscatedCt: pl.confiscatedCt,
      avgMargin: pl.marginN ? pl.marginSum / pl.marginN : 0,
      milestones: Object.fromEntries(Object.entries(pl.milestones).map(([k, v]) => [k, v / w.tpd])),
      levelHandel: w.levelHandel(pl),
      levelSchmuggel: w.levelSchmuggel(pl),
      stuckDays: pl.stuckDays,
      recoveries: pl.recoveries,
      vehicle: pl.active,
      bankEnd: pl.bank,
      washedCt: pl.washedCt,
      confiscatedCashCt: pl.confiscatedCashCt,
      confiscatedGoodsCt: pl.confiscatedCt,
      loans: pl.loans,
      loanOpenEnd: pl.debt,
      papersHits: pl.papersHits,
      levelFinanzen: w.levelFinanzen(pl),
    })),
    population: {
      nwFinal: w.players.map((pl) => w.networth(pl)),
      profiles: w.players.map((pl) => pl.profile.id),
      stuckDays: w.players.map((pl) => pl.stuckDays),
      loans: w.players.map((pl) => pl.loans),
      debtEnd: w.players.map((pl) => pl.debt),
      busts: w.players.map((pl) => pl.busts),
      confiscations: w.players.map((pl) => (pl.lastConfiscationTick >= 0 || pl.confiscatedCt > 0 ? 1 : 0)),
      crash: w.players.map((pl) => {
        const below = w.networth(pl) < start;
        const day = below ? (lastAbove.get(pl.id) ?? 0) + 1 : null;
        let maxBustShare = 0;
        let maxBustVehicle: string | null = null;
        for (const b of pl.bustLog) {
          const share = b.nwBefore > 0 ? (b.nwBefore - b.nwAfter) / b.nwBefore : 0;
          if (share > maxBustShare) {
            maxBustShare = share;
            maxBustVehicle = b.vehicle;
          }
        }
        const byControl = day !== null && pl.bustLog.some((b) => b.t >= (day - 2) * w.tpd && b.t < day * w.tpd);
        const hist = nwPrevDay.get(pl.id) ?? [];
        const nwBeforeCrashEur = day !== null && day >= 2 ? Math.round((hist[day - 2] ?? start) / 100) : day !== null ? start / 100 : null;
        return { day, byControl, everBelow: everBelow.has(pl.id), maxBustShare, maxBustVehicle, nwBeforeCrashEur, nwFinalEur: Math.round(w.networth(pl) / 100), cityEnd: pl.trip ? pl.trip.to : pl.city, stuckDays: pl.stuckDays };
      }),
    },
    market: { dailyPriceRatio, dailyScarce, dailyVolumeCt, perMarket },
    moneySupply,
    handover,
    ledger: w.ledger,
    events: w.events,
    invariantViolations: w.invariantViolations,
    stateHash: simpleHash(hashInput),
    plan: Object.fromEntries(w.planLog),
    fair: w.fair ? fairResult(w) : undefined,
    fareDodge: w.o.fareDodgeQ !== undefined ? { trips: w.fareDodges, caught: w.fareCaught } : undefined,
  };
}

function fairResult(w: World): NonNullable<SeedResult['fair']> {
  const f = w.fair!;
  f.finish(w.players.flatMap((pl) => (pl.fair ? [pl.fair] : [])));
  const day = Math.floor(w.t / w.tpd);
  return {
    fidelity: Object.fromEntries([...f.fidelity].map(([k, v]) => [k, { ...v }])),
    dayTurnoverCt: f.dayTurnovers,
    knowledge: w.players.map((pl) => {
      const lv = w.cities.map((c) => f.level(pl.fair!, c, day));
      return { profile: pl.profile.id, maxLevel: Math.max(...lv), known: lv.filter((x) => x >= 1).length };
    }),
  };
}

/** Top-Routen nach F-NPC-01-Marge bei k = 0 (Gleichgewichtsbestände), als „von>nach/ware“. */
export function topNpcRoutes(p: Params, n: number): string[] {
  const rows: Array<[string, number]> = [];
  for (const [a, g] of markets(p, 'earth'))
    for (const [b, g2] of markets(p, 'earth')) {
      if (g !== g2 || a === b) continue;
      const f = npcRouteFlow(p, a, b, g, targetStock(p, a, g), targetStock(p, b, g), 0);
      rows.push([`${a}>${b}/${g}`, f.margin]);
    }
  return rows.sort((x, y) => y[1] - x[1]).slice(0, n).map((r) => r[0]);
}

// ---------------------------------------------------------------- Statistik
export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export function gini(xs: number[]): number {
  const s = xs.map((x) => Math.max(0, x)).sort((a, b) => a - b);
  const n = s.length;
  const sum = s.reduce((a, b) => a + b, 0);
  if (!n || !sum) return 0;
  let acc = 0;
  s.forEach((x, i) => (acc += (2 * (i + 1) - n - 1) * x));
  return acc / (n * sum);
}

export function sfr(ledger: Ledger): number {
  const f = FAUCETS.reduce((a, k) => a + ledger[k], 0);
  const s = SINKS.reduce((a, k) => a + ledger[k], 0);
  return f ? s / f : 0;
}

function simpleHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
