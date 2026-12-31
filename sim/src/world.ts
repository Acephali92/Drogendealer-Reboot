/**
 * Simulationswelt: Märkte der Erde, Spieler-Bots, Tick-Reihenfolge laut Agent 2 (README §4).
 * Nicht abgedeckt (Agent-2-Systeme, spätere Phase): Kampf, Clans, Geldwäsche, Immobilien, Weltraum.
 */
import { decide, type Plan } from './bots/decide.js';
import { type BotProfile, PROFILES, type ProfileId } from './bots/profiles.js';
import {
  ceilCt,
  demand,
  equilibriumPrice,
  type MarketMods,
  marketPrice,
  markets,
  applyEventShock,
  noiseStep,
  pickEvent,
  refStock,
  stockStep,
  targetStock,
} from './model/economy.js';
import {
  combinedNoise,
  consumerSatisfaction,
  policePressureDecay,
  policePressureUpdate,
  supplyResponse,
  wealthCycle,
  weekendFactor,
} from './model/extensions.js';
import { buyCost, carryCapacity, sellRevenue, spoiledQuantity, spread, tradeHeat } from './model/trade.js';
import {
  bust,
  controlProbability,
  controlTick as controlTickAt,
  firstControlSegment,
  distance,
  fuelCost,
  heatDecaySegments,
  level,
  trainCost,
  travelTicks,
  xpHandel,
  xpSchmuggel,
  xpFinanzen,
} from './model/travel.js';
import { expectedRate, loanSharkEligible, loanSharkRepay, loanSharkRepayTotal, papersConfiscation, tiers, wash as washTier } from './model/laundering.js';
import { npcTraderFlows } from './model/npc.js';
import { type CalendarEvent, calendarEffects, dateOfDay } from './model/calendar.js';
import { type EstSource, type FairPlayer, FairWorld } from './fairworld.js';
import type { Params, Proposals } from './params.js';
import { normal, uniform } from './rng.js';

export interface SimOptions {
  seed: string;
  days: number;
  /** F-ECO-10…14 (wirtschaftliche Eigendynamik) */
  economyExt: boolean;
  /** NPC-Händler F-NPC-01 (Regel, Agent 2) mit Intensität npcIntensity */
  npc: boolean;
  /** NPC-Intensität k (ADR-016, F-NPC-04) */
  npcIntensity: number;
  /** [Design] Agent 5: Kundenbindung/Abwanderung (NPC-1b) und Polizeidruck (NPC-4) */
  npcExt?: boolean;
  /**
   * T-129 Kalender-Events: Startdatum ("YYYY-MM-DD") des Spieltags 0. Aktiv, wenn gesetzt und die
   * Parameter `[calendar_events.*]` enthalten. Wirkung: Nachfrage-Faktor auf M_d, Polizei π_eff = min(1, π · f).
   */
  calendarStart?: string;
  /** Startkredit gegen Sackgassen (PROGRESSION_MODEL.md §6) */
  safetyNet: boolean;
  /** Anteil der Ladung, der bei einer Kontrolle beschlagnahmt wird (Regel Agent 2: 1,0; Vorschlag Agent 5: 0,5) */
  confiscationShare?: number;
  /** [Design] F-PRG-01 Organisationskosten (proposals.toml [progression]) */
  wealthSink?: boolean;
  /**
   * ADR-023 / T-120 (Agent 2): Kontrolle beschlagnahmt Ware + gesamtes Schwarzgeld, keine Strafe;
   * Bankkonto (Weißgeld), Waschstufen F-ML-07…09, Kredithai F-ML-10 (Werte aus parameters.toml).
   */
  adr023?: boolean;
  /** ADR-023: Bots waschen (Waschstufen aktiv). */
  laundering?: boolean;
  /** ADR-023: Kredithai aktiv. */
  loanShark?: boolean;
  /** [Design] Kredithai nur innerhalb von 7 Tagen nach einer Beschlagnahme */
  loanAfterConfiscation?: boolean;
  /** [Design] Kredithai zahlt aufs Bankkonto (Weißgeld) statt als Schwarzgeld */
  loanToBank?: boolean;
  /**
   * T-802 (a), ADR-026/027: Bots kennen genaue Preise nur vor Ort; Fernpreise aus Ruf, Tendenz und Erinnerung
   * (fairness.md F-FAIR-01 … 04, sim/src/fairworld.ts). Aus = bitgleich zum Vollwissen.
   */
  fairInfo?: boolean;
  /** T-802: Schwelle knowledge.min_daily_turnover (ct) für Experimente überschreiben */
  fairMinTurnover?: number;
  /** T-802 Sensitivität: Startwert des gelernten Prognosefaktors (Misstrauen gegenüber Gerüchten), Standard 1 */
  fairForecastStart?: number;
  /** T-802 Sensitivität: ohne Erinnerung nur Klischee-Routen (Einkauf „billig/spottbillig“, Verkauf „teuer/sündhaft“) */
  fairCliche?: boolean;
  /** T-802 Hebel (a) Startwissen: Ortskenntnis „Bekannt“ in der Startstadt und einmalige Erinnerung an Startstadt + 3 nächste Städte */
  fairStartKnowledge?: boolean;
  /** T-802 Hebel (b): Tendenz ab Tick 0 (in der ersten Periode der Startzustand statt nichts) */
  fairTrendFromZero?: boolean;
  /** T-802 Hebel (c): Einsteiger-Hinweis auf eine Klischee-Route ab der Startstadt (Normalpreise beider Märkte) */
  fairHint?: boolean;
  /** T-802 Hebel (d): Faktor auf den Bahnpreis bis Schmuggel-Level 3 (Einsteigertarif), z. B. 0,5 */
  trainBeginnerFactor?: number;
  /** T-802 Hebel (d): Schmuggel-Level, bis zu dem der Einsteigertarif gilt (Standard 3; O2 = 5) */
  trainBeginnerLevel?: number;
  /** T-802 Hebel (a'), PO 2026-12-26: nur Ortskenntnis „Bekannt“ in der Startstadt, ohne Erinnerung an andere Städte */
  fairStartKnown?: boolean;
  /** T-802 (b): Aktionszeitpunkte (Kauf, Verkauf, Abfahrt) der beobachteten Spieler protokollieren */
  activityLog?: boolean;
  /**
   * F-TRV-07 (Entwurf, PO 2026-12-30): Schwarzfahren für Einsteiger. Bahn ohne Ticket bis Schmuggel-Level
   * < fareDodgeLevel (Standard 5); je Segment Wurf U(seed, t, "fare/<reise>", j) < q, höchstens ein Erwischen;
   * erwischt: Ankunft und spätere Kontrolle + fareDodgeDelay Ticks. Bots fahren immer schwarz, solange erlaubt.
   */
  fareDodgeQ?: number;
  fareDodgeDelay?: number;
  fareDodgeLevel?: number;
  /**
   * Bot-Wiederanlauf (T-802-Diagnose 365 Tage): ohne profitable Option (1) Prognosefaktor je Leerlauf-Entscheidung
   * um 2 % der Lücke Richtung 1 (sonst lernt der Bot nie wieder, weil er nur beim Handeln lernt) und
   * (2) Fahrzeug verkaufen, wenn das Geld unter 5 % seines Wiederverkaufswerts liegt (Ladung leer).
   */
  botRestart?: boolean;
  /** T-802: beobachtete Spieler starten als Veteranen (Ortskenntnis „Einheimisch“ überall, Erinnerung an alle Märkte) */
  fairVeteranTracked?: boolean;
}

export interface Market {
  key: string;
  city: string;
  good: string;
  S: number;
  x: number;
  event: string | null;
  r: number;
  /** Erweiterungen */
  sat: number;
  sup: number;
  pStar: number;
  /** Tageswerte für Metriken */
  dayPriceSum: number;
  dayScarceTicks: number;
  dayTicks: number;
  dayVolumeCt: number;
}

export interface Lot {
  q0: number;
  t0: number;
}

export type Ledger = Record<
  | 'sale'
  | 'purchase'
  | 'fuel'
  | 'train'
  | 'fine'
  | 'bribe'
  | 'vehicleBuy'
  | 'vehicleSell'
  | 'loan'
  | 'debtRepay'
  | 'orgCost'
  | 'confiscation'
  | 'washFee'
  | 'papers',
  number
>;

export function emptyLedger(): Ledger {
  return { sale: 0, purchase: 0, fuel: 0, train: 0, fine: 0, bribe: 0, vehicleBuy: 0, vehicleSell: 0, loan: 0, debtRepay: 0, orgCost: 0, confiscation: 0, washFee: 0, papers: 0 };
}

export const FAUCETS: Array<keyof Ledger> = ['sale', 'vehicleSell', 'loan'];
export const SINKS: Array<keyof Ledger> = ['purchase', 'fuel', 'train', 'fine', 'bribe', 'vehicleBuy', 'debtRepay', 'orgCost', 'confiscation', 'washFee', 'papers'];

export interface Trip {
  id: string;
  from: string;
  to: string;
  departTick: number;
  arriveTick: number;
  controlTick: number | null;
  /** F-TRV-07: Segment, in dem der Schwarzfahrer erwischt wurde (null = nicht erwischt bzw. Ticket) */
  fareCaughtSegment?: number | null;
  vehicle: string | null;
  km: number;
  hv: number;
  plan: Plan | null;
}

export interface Player {
  id: string;
  profile: BotProfile;
  tracked: boolean;
  /** Schwarzgeld (mitgeführt, bei Kontrolle beschlagnahmbar) */
  cash: number;
  /** Weißgeld auf dem Bankkonto (ADR-023, sicher vor Kontrollen) */
  bank: number;
  debt: number;
  city: string;
  vehicles: string[];
  active: string | null;
  lots: Map<string, Lot[]>;
  xpHandel: number;
  xpSchmuggel: number;
  heat: Map<string, { H: number; t: number }>;
  trip: Trip | null;
  plan: Plan | null;
  sessions: Array<[number, number]>;
  sessionsDay: number;
  ledger: Ledger;
  trips: number;
  busts: number;
  bribesOk: number;
  confiscatedCt: number;
  marginSum: number;
  marginN: number;
  milestones: Record<string, number>;
  lastLoanDay: number;
  stuckDays: number;
  recoveries: number;
  /** Einkaufsstadt je Ware (für Routen-Kennzahl F-NPC-04) */
  buyCity: Map<string, string>;
  /** Gelernter Prognosefaktor: tatsächlicher ÷ erwarteter Verkaufserlös (gleitender Mittelwert) */
  forecastBias: number;
  /** ADR-023 */
  xpFinanzen: number;
  washedCt: number;
  washDay: number;
  washUsedToday: Map<string, number>;
  washOps: number;
  w4Credits: Array<[number, number]>;
  confiscatedCashCt: number;
  loans: number;
  papersHits: number;
  lastConfiscationTick: number;
  /** Diagnose B-13: jede Beschlagnahme (reine Messung, beeinflusst den Ablauf nicht) */
  bustLog: BustRecord[];
  /** T-802: Erinnerung und Ortskenntnis (nur mit fairInfo) */
  fair?: FairPlayer;
  /** T-802 (b): Ticks der Aktionen (nur beobachtete Spieler mit activityLog) */
  actions?: number[];
}

/** Diagnose B-13: eine Kontrolle mit Beschlagnahme (ADR-023). */
export interface BustRecord {
  t: number;
  /** beschlagnahmte Ware zu P_base, ct */
  goodsCt: number;
  /** beschlagnahmtes Schwarzgeld, ct */
  cashCt: number;
  nwBefore: number;
  nwAfter: number;
  vehicle: string | null;
  /** Bestechung versucht und gescheitert */
  bribeFailed: boolean;
}

export class World {
  readonly p: Params;
  readonly pr: Proposals;
  readonly o: SimOptions;
  readonly tpd: number;
  readonly cities: string[];
  readonly goods: string[];
  readonly markets = new Map<string, Market>();
  private readonly byCity = new Map<string, Map<string, Market>>();
  readonly players: Player[] = [];
  /** Regionales Rauschen je Ware (F-ECO-11) */
  readonly regionalX = new Map<string, number>();
  readonly cityPhase = new Map<string, number>();
  readonly crisisUntil = new Map<string, number>();
  readonly policePressure = new Map<string, number>();
  readonly ledger: Ledger = emptyLedger();
  t = 0;
  invariantViolations: string[] = [];
  events = 0;
  /** NPC-Händler: bewegte Warenmenge × P_base (ct) */
  npcVolume = 0;
  /** T-802: Marktwissen (null ohne fairInfo) */
  readonly fair: FairWorld | null = null;
  /** T-802: realisierter ÷ erwarteter Erlös je Handelsfahrt, nach Schätzquelle/Ortskenntnis-Stufe (reine Messung) */
  readonly planLog = new Map<string, number[]>();

  logPlan(src: string, level: number, ratio: number): void {
    const k = `${src}/${level}`;
    (this.planLog.get(k) ?? this.planLog.set(k, []).get(k)!).push(ratio);
  }

  constructor(p: Params, pr: Proposals, o: SimOptions) {
    this.p = p;
    this.pr = pr;
    this.o = o;
    this.tpd = p.meta.ticks_per_day;
    const cal = (p as { calendar_events?: Record<string, CalendarEvent> }).calendar_events;
    this.calendar = o.calendarStart && cal && Object.keys(cal).length ? cal : null;
    this.cities = Object.keys(p.city);
    this.goods = [...new Set(markets(p, 'earth').map(([, g]) => g))];
    for (const [city, good] of markets(p, 'earth')) {
      const key = `${city}/${good}`;
      const mk: Market = {
        key,
        city,
        good,
        S: targetStock(p, city, good),
        x: 0,
        event: null,
        r: 0,
        sat: 1,
        sup: 1,
        pStar: equilibriumPrice(p, city, good),
        dayPriceSum: 0,
        dayScarceTicks: 0,
        dayTicks: 0,
        dayVolumeCt: 0,
      };
      this.markets.set(key, mk);
      if (!this.byCity.has(city)) this.byCity.set(city, new Map());
      this.byCity.get(city)!.set(good, mk);
    }
    for (const g of this.goods) this.regionalX.set(g, 0);
    for (const c of this.cities) {
      this.cityPhase.set(c, 2 * Math.PI * uniform(o.seed, 0, `phase/${c}`));
      this.crisisUntil.set(c, -1);
      this.policePressure.set(c, 0);
    }
    if (o.fairInfo) this.fair = new FairWorld(p, [...this.markets.values()], (key) => this.price(this.markets.get(key)!), o.fairMinTurnover, o.fairTrendFromZero ?? false);
  }

  // ---------------------------------------------------------------- Spieler
  addPlayer(id: string, profileId: ProfileId, tracked: boolean, startCity: string): Player {
    const pl: Player = {
      id,
      profile: PROFILES[profileId],
      tracked,
      cash: this.p.player.start_cash_black,
      bank: this.p.player.start_cash_white,
      debt: 0,
      city: startCity,
      vehicles: [],
      active: null,
      lots: new Map(),
      xpHandel: 0,
      xpSchmuggel: 0,
      heat: new Map(),
      trip: null,
      plan: null,
      sessions: [],
      sessionsDay: -1,
      ledger: emptyLedger(),
      trips: 0,
      busts: 0,
      bribesOk: 0,
      confiscatedCt: 0,
      marginSum: 0,
      marginN: 0,
      milestones: {},
      lastLoanDay: -999,
      stuckDays: 0,
      recoveries: 0,
      forecastBias: this.o.fairInfo && this.o.fairForecastStart !== undefined ? this.o.fairForecastStart : 1,
      buyCity: new Map(),
      xpFinanzen: 0,
      washedCt: 0,
      washDay: -1,
      washUsedToday: new Map(),
      washOps: 0,
      w4Credits: [],
      confiscatedCashCt: 0,
      loans: 0,
      papersHits: 0,
      lastConfiscationTick: -1e9,
      bustLog: [],
    };
    if (tracked && this.o.activityLog) pl.actions = [];
    if (this.fair) {
      pl.fair = this.fair.newPlayer();
      if (this.o.fairStartKnown) this.fair.startKnowledge(pl.fair, startCity, [], Math.floor(this.t / this.tpd), this.t, () => []);
      if (this.o.fairStartKnowledge) this.fair.startKnowledge(pl.fair, startCity, this.nearest(startCity, 3), Math.floor(this.t / this.tpd), this.t, (c) => [...this.byCity.get(c)!.keys()].map((g) => `${c}/${g}`));
      if (this.o.fairHint) this.fair.hint(pl.fair, startCity, this.cities, this.p.player.backpack_capacity, (a, b) => trainCost(this.p, distance(this.p, a, b)));
      if (tracked && this.o.fairVeteranTracked) this.fair.makeVeteran(pl.fair, this.cities, Math.floor(this.t / this.tpd), this.t, [...this.markets.keys()]);
    }
    this.players.push(pl);
    return pl;
  }

  levelHandel(pl: Player): number {
    return level(this.p, pl.xpHandel);
  }

  levelSchmuggel(pl: Player): number {
    return level(this.p, pl.xpSchmuggel);
  }

  /** Polizeistärke für F-TRV-04: nur mit Sim-Erweiterung NPC-4 (`npcExt`) variabel, sonst der Parameterwert (Domain). */
  private policeOf(): ((cid: string) => number) | undefined {
    return this.o.npcExt || this.calendar ? (cid) => this.police(cid) : undefined;
  }

  /** T-129: Kalender-Events, null ohne `calendarStart` oder ohne `[calendar_events.*]`. */
  private readonly calendar: Record<string, CalendarEvent> | null = null;
  private calDay = -1;
  private calDemand: ReadonlyMap<string, number> = new Map<string, number>();
  private calPolice: ReadonlyMap<string, number> = new Map<string, number>();
  /** Aktive Kalender-Events je Spieltag (für Auswertungen) */
  /** F-TRV-07: Anzahl Schwarzfahrten und Erwischte (Diagnose) */
  fareDodges = 0;
  fareCaught = 0;
  readonly calendarLog: Array<{ day: number; active: readonly string[] }> = [];

  private updateCalendar(): void {
    if (!this.calendar) return;
    const day = Math.floor(this.t / this.tpd);
    if (day === this.calDay) return;
    this.calDay = day;
    const eff = calendarEffects(this.calendar, dateOfDay(this.o.calendarStart!, day));
    this.calDemand = eff.demand;
    this.calPolice = eff.police;
    this.calendarLog.push({ day, active: eff.active });
  }

  /** Polizeistärke ohne Kalender: Basis, mit NPC-4 um den aktuellen Polizeidruck erhöht. */
  private npcPolice(city: string): number {
    const base = this.p.city[city]!.police;
    return this.o.npcExt ? Math.min(1, base * (1 + (this.policePressure.get(city) ?? 0))) : base;
  }

  police(city: string): number {
    const npc = this.npcPolice(city);
    const cal = this.calPolice.get(city);
    return cal === undefined ? npc : Math.min(1, npc * cal);
  }

  /** Kalender-Polizeifaktoren je Spieltag (T-133, für vergangene Tage im Heat-Zerfall). */
  private readonly calPoliceByDay = new Map<number, ReadonlyMap<string, number>>();

  /**
   * T-133: π_eff am Spieltag `day` = min(1, π_NPC · Kalenderfaktor des Tages) (F-CTY-04).
   * [Annahme] Der NPC-4-Anteil (Polizeidruck) wird zum Lesezeitpunkt genommen, nicht je Tag nachgehalten.
   */
  policeOnDay(city: string, day: number): number {
    const npc = this.npcPolice(city);
    if (!this.calendar) return npc;
    let m = this.calPoliceByDay.get(day);
    if (!m) {
      m = calendarEffects(this.calendar, dateOfDay(this.o.calendarStart!, day)).police;
      this.calPoliceByDay.set(day, m);
    }
    const cal = m.get(city);
    return cal === undefined ? npc : Math.min(1, npc * cal);
  }

  /** F-CTY-01 mit π_eff je Tag (T-133): Tick k zerfällt mit π des Spieltags ⌊k / tpd⌋, k = t_Heat + 1 … t. */
  heatOf(pl: Player, city: string): number {
    const h = pl.heat.get(city);
    if (!h) return 0;
    const tpd = this.tpd;
    return heatDecaySegments(
      this.p,
      h.H,
      city,
      h.t,
      this.t,
      (k) => (Math.floor(k / tpd) + 1) * tpd,
      (c, k) => this.policeOnDay(c, Math.floor(k / tpd)),
    );
  }

  addHeat(pl: Player, city: string, f: (H: number) => number): void {
    pl.heat.set(city, { H: f(this.heatOf(pl, city)), t: this.t });
  }

  cargoQty(pl: Player, good: string): number {
    let q = 0;
    for (const lot of pl.lots.get(good) ?? []) q += spoiledQuantity(this.p, lot.q0, good, this.t - lot.t0);
    return q;
  }

  cargo(pl: Player): Record<string, number> {
    const out: Record<string, number> = {};
    for (const g of pl.lots.keys()) {
      const q = this.cargoQty(pl, g);
      if (q > 0) out[g] = q;
    }
    return out;
  }

  cargoVolume(pl: Player): number {
    let v = 0;
    for (const [g, q] of Object.entries(this.cargo(pl))) v += q * this.p.goods[g]!.volume;
    return v;
  }

  capacity(pl: Player): number {
    return carryCapacity(this.p, pl.active);
  }

  goodsValue(pl: Player): number {
    let v = 0;
    for (const [g, q] of Object.entries(this.cargo(pl))) v += q * this.p.goods[g]!.base_price;
    return v;
  }

  /** F-GLB-03 ohne Clan/Weißgeld: Bargeld − Schuld + Sachwerte (Kaufpreis) + Σ q·P_base. */
  networth(pl: Player): number {
    let assets = 0;
    for (const v of pl.vehicles) assets += this.p.vehicles[v]!.price;
    return pl.cash + pl.bank - pl.debt + assets + this.goodsValue(pl);
  }

  /** Verfügbares Geld: Schwarz + Weiß (Einkauf mit Weißgeld erlaubt, trade.md). */
  liquid(pl: Player): number {
    return pl.cash + pl.bank;
  }

  /** Zahlung: zuerst Schwarzgeld, dann Weißgeld (trade.md „Schwarzgeld zuerst“). */
  pay(pl: Player, amount: number): boolean {
    if (amount > this.liquid(pl)) return false;
    const fromCash = Math.min(pl.cash, amount);
    pl.cash -= fromCash;
    pl.bank -= amount - fromCash;
    return true;
  }

  levelFinanzen(pl: Player): number {
    return level(this.p, pl.xpFinanzen);
  }

  // ---------------------------------------------------------------- Märkte
  mods(m: Market): MarketMods {
    let dem = 1;
    let sup = 1;
    let wealth = 1;
    if (m.event) {
      const ev = this.p.events[m.event]!;
      dem *= ev.demand_mult;
      sup *= ev.supply_mult;
    }
    if (this.o.economyExt) {
      wealth = wealthCycle(this.pr, this.t, this.tpd, this.cityPhase.get(m.city)!);
      if ((this.crisisUntil.get(m.city) ?? -1) > this.t) dem *= this.pr.economy_ext.crisis_demand_mult;
      dem *= weekendFactor(this.pr, this.t, this.tpd, m.good);
      sup *= m.sup;
    }
    if (this.o.npcExt) dem *= m.sat;
    if (this.calendar) dem *= this.calDemand.get(m.key) ?? 1;
    return { demand: dem, supply: sup, wealth };
  }

  marketState(m: Market) {
    return { S: m.S, x: m.x, mods: this.mods(m) };
  }

  price(m: Market): number {
    return marketPrice(this.p, m.city, m.good, m.S, m.x, this.mods(m));
  }

  market(city: string, good: string): Market | undefined {
    return this.byCity.get(city)?.get(good);
  }

  /** Schritt 1 + 2 der Tick-Reihenfolge: Ereignisse, dann Märkte (F-ECO-09, -05, -04, -06). */
  private tickMarkets(): void {
    const { p, o, t } = this;
    this.updateCalendar();
    if (o.economyExt) {
      for (const g of this.goods) {
        const vol = p.goods[g]!.volatility;
        this.regionalX.set(g, noiseStep(p, this.regionalX.get(g)!, vol, normal(o.seed, t, `region/${g}`, 1)));
      }
      if (t % this.tpd === 0) {
        for (const c of this.cities) {
          if ((this.crisisUntil.get(c) ?? -1) <= t && uniform(o.seed, t, `crisis/${c}`) < this.pr.economy_ext.crisis_probability_per_day) {
            const [lo, hi] = this.pr.economy_ext.crisis_duration_days;
            const days = lo + Math.floor(uniform(o.seed, t, `crisis/${c}`, 1) * (hi - lo + 1));
            this.crisisUntil.set(c, t + days * this.tpd);
            this.events++;
          }
        }
      }
    }
    // 1. Ereignisse (F-ECO-09). Domain-marketTick (T-103) bündelt Ereignis und Bestandsschritt je Markt;
    //    die NPC-Flüsse liegen laut npc.md §5 dazwischen, deshalb hier getrennt mit denselben
    //    Domain-Bausteinen und RNG-Schlüsseln (`<stadt>/<ware>` 0 = Ereignis, 1 = Rauschen).
    for (const m of this.markets.values()) {
      if (m.event === null) {
        const ev = pickEvent(p, uniform(o.seed, t, m.key, 0));
        if (ev) {
          m.event = ev;
          m.r = p.events[ev]!.duration;
          m.S = applyEventShock(p, m.S, ev);
          this.events++;
        }
      }
    }
    // 2a. NPC-Händlerflüsse (F-NPC-01, npc.md §5: vor den Märkten)
    if (o.npc) this.npcTraders();
    // 2b. Märkte: Rauschen, Bestand, Preis (F-ECO-05/04/06)
    for (const m of this.markets.values()) {
      const vol = p.goods[m.good]!.volatility;
      const xLocal = noiseStep(p, o.economyExt ? (m as Market & { xl?: number }).xl ?? m.x : m.x, vol, normal(o.seed, t, m.key, 1));
      if (o.economyExt) {
        (m as Market & { xl?: number }).xl = xLocal;
        m.x = combinedNoise(this.pr, xLocal, this.regionalX.get(m.good)!);
      } else {
        m.x = xLocal;
      }
      const mods = this.mods(m);
      m.S = stockStep(p, m.S, targetStock(p, m.city, m.good, mods));
      const P = marketPrice(p, m.city, m.good, m.S, m.x, mods);
      const sRef = refStock(p, m.city, m.good, mods);
      if (o.economyExt) m.sup = supplyResponse(this.pr, m.sup, P / m.pStar);
      if (o.npcExt) m.sat = consumerSatisfaction(this.pr, m.sat, m.S / sRef);
      if (m.event) {
        m.r -= 1;
        if (m.r <= 0) m.event = null;
      }
      m.dayPriceSum += P / m.pStar;
      m.dayTicks += 1;
      if (m.S / sRef < 0.5) m.dayScarceTicks += 1;
    }
    if (o.npcExt) for (const c of this.cities) this.policePressure.set(c, policePressureDecay(this.pr, this.policePressure.get(c)!));
    this.fair?.afterMarkets(t);
  }

  /** F-NPC-01 (Agent 2, npc.md): NPC-Händlerflüsse, gleichzeitig aus demselben Zustand. */
  private npcTraders(): void {
    const k = this.o.npcIntensity;
    if (k <= 0) return;
    for (const g of this.goods) {
      const list = this.cities.map((c) => this.market(c, g)).filter((m): m is Market => !!m);
      if (list.length < 2) continue;
      const S: Record<string, number> = {};
      for (const m of list) S[m.city] = m.S;
      const next = npcTraderFlows(this.p, g, S, k, (c) => this.mods(this.market(c, g)!));
      for (const m of list) {
        const moved = next[m.city]! - m.S;
        if (moved > 0) this.npcVolume += moved * this.p.goods[g]!.base_price;
        m.S = next[m.city]!;
      }
    }
  }

  // ---------------------------------------------------------------- Handel
  /** F-NPC-04 Kennzahlen: letzter Spieler-Handel je Markt, Verkäufer je Route (Herkunft→Ziel/Ware) */
  readonly marketLastTx = new Map<string, number>();
  readonly routeSellers = new Map<string, Map<string, number>>();
  onlineNow = 0;

  buy(pl: Player, good: string, q: number): boolean {
    const m = this.market(pl.city, good);
    if (!m || q <= 0) return false;
    let res;
    try {
      res = buyCost(this.p, m.city, good, this.marketState(m), q, this.levelHandel(pl));
    } catch {
      return false;
    }
    if (!this.pay(pl, res.cost)) return false;
    m.S = res.S;
    m.dayVolumeCt += res.cost;
    this.book(pl, 'purchase', res.cost);
    const lots = pl.lots.get(good) ?? [];
    lots.push({ q0: q, t0: this.t });
    pl.lots.set(good, lots);
    pl.buyCity.set(good, pl.city);
    pl.actions?.push(this.t);
    if (pl.fair) this.fair!.onTrade(pl.fair, pl.city, Math.floor(this.t / this.tpd), res.cost);
    this.marketLastTx.set(m.key, this.t);
    pl.xpHandel += xpHandel(this.p, res.cost);
    this.addHeat(pl, pl.city, (H) => tradeHeat(this.p, H, res.cost, good));
    if (this.o.npcExt) this.policePressure.set(pl.city, policePressureUpdate(this.pr, this.policePressure.get(pl.city)!, res.cost));
    return true;
  }

  sell(pl: Player, good: string): number {
    const m = this.market(pl.city, good);
    const q = this.cargoQty(pl, good);
    pl.lots.delete(good);
    if (!m || q <= 0) return 0;
    const res = sellRevenue(this.p, m.city, good, this.marketState(m), q, this.levelHandel(pl));
    m.S = res.S;
    this.marketLastTx.set(m.key, this.t);
    const from = pl.buyCity.get(good);
    if (from && from !== pl.city) {
      const rk = `${from}>${pl.city}/${good}`;
      if (!this.routeSellers.has(rk)) this.routeSellers.set(rk, new Map());
      this.routeSellers.get(rk)!.set(pl.id, this.t);
    }
    m.dayVolumeCt += res.revenue;
    pl.actions?.push(this.t);
    if (pl.fair) this.fair!.onTrade(pl.fair, pl.city, Math.floor(this.t / this.tpd), res.revenue);
    this.book(pl, 'sale', res.revenue);
    pl.cash += res.revenue;
    if (pl.debt > 0) {
      const pay =
        this.o.adr023 && this.p.loan_shark
          ? loanSharkRepay(this.p, res.revenue, pl.debt)
          : Math.min(pl.debt, Math.floor(res.revenue * (this.p.travel.debt_repayment_rate ?? 0.5)));
      pl.debt -= pay;
      pl.cash -= pay;
      this.book(pl, 'debtRepay', pay);
    }
    pl.xpHandel += xpHandel(this.p, res.revenue);
    this.addHeat(pl, pl.city, (H) => tradeHeat(this.p, H, res.revenue, good));
    if (this.o.npcExt) this.policePressure.set(pl.city, policePressureUpdate(this.pr, this.policePressure.get(pl.city)!, res.revenue));
    return res.revenue;
  }

  buyVehicle(pl: Player, v: string): boolean {
    const price = this.p.vehicles[v]!.price;
    const resale = pl.active ? Math.floor(this.p.vehicles[pl.active]!.price * (this.p.travel.vehicle_resale_rate ?? 0.6)) : 0;
    if (this.liquid(pl) + resale < price) return false;
    if (pl.active) {
      pl.cash += resale;
      this.book(pl, 'vehicleSell', resale);
      pl.vehicles = pl.vehicles.filter((x) => x !== pl.active);
    }
    this.pay(pl, price);
    this.book(pl, 'vehicleBuy', price);
    pl.vehicles.push(v);
    pl.active = v;
    if (pl.milestones[`vehicle:${v}`] === undefined) pl.milestones[`vehicle:${v}`] = this.t;
    return true;
  }

  /** Fahrzeug zum Wiederverkaufswert verkaufen (travel.vehicle_resale_rate). */
  sellVehicle(pl: Player): boolean {
    if (!pl.active) return false;
    const resale = Math.floor(this.p.vehicles[pl.active]!.price * (this.p.travel.vehicle_resale_rate ?? 0.6));
    pl.vehicles = pl.vehicles.filter((x) => x !== pl.active);
    pl.active = null;
    pl.cash += resale;
    this.book(pl, 'vehicleSell', resale);
    pl.recoveries += 1;
    return true;
  }

  // ---------------------------------------------------------------- Reisen
  depart(pl: Player, to: string, plan: Plan | null): boolean {
    const { p } = this;
    const d = distance(p, pl.city, to);
    const vehicle = pl.active;
    const cost = vehicle ? fuelCost(p, d, vehicle, pl.city) : this.trainFare(pl, d);
    if (cost > this.liquid(pl)) return false;
    if (!vehicle && this.cargoVolume(pl) > p.player.backpack_capacity) return false;
    this.pay(pl, cost);
    this.book(pl, vehicle ? 'fuel' : 'train', cost);
    const T = travelTicks(p, d, vehicle ? p.vehicles[vehicle]!.speed : p.travel.train_speed);
    const cargo = this.cargo(pl);
    const hide = vehicle ? p.vehicles[vehicle]!.hide : 0;
    const c = controlProbability(p, pl.city, to, cargo, this.heatOf(pl, pl.city), hide, this.levelSchmuggel(pl), this.policeOf());
    const id = `${pl.id}/${pl.trips}`;
    let controlTick: number | null = null;
    let controlSeg: number | null = null;
    if (Object.keys(cargo).length > 0) {
      // F-TRV-04 (Domain): Segmente j = 1…n bei Abfahrt würfeln, höchstens eine Kontrolle je Reise
      const hit = firstControlSegment(this.o.seed, this.t, id, c.n, c.pSeg);
      if (hit) controlTick = controlTickAt(this.t, T, hit.segment, c.n);
      controlSeg = hit?.segment ?? null;
    }
    // F-TRV-07: Schwarzfahren (auch ohne Ware gewürfelt; der Schaffner prüft Tickets)
    let arriveTick = this.t + T;
    let fareCaughtSegment: number | null = null;
    if (!vehicle && this.dodging(pl)) {
      const n = Math.ceil(d / p.travel.segment_km - 1e-9);
      const q = this.o.fareDodgeQ!;
      for (let j = 1; j <= n; j++) {
        if (uniform(this.o.seed, this.t, `fare/${id}`, j) < q) { fareCaughtSegment = j; break; }
      }
      if (fareCaughtSegment !== null) {
        const D = this.o.fareDodgeDelay ?? 0;
        arriveTick += D;
        // [Annahme] Kontrolle im selben Segment findet vor dem Erwischen statt; nur spätere Segmente verschieben sich
        if (controlTick !== null && controlSeg !== null && controlSeg > fareCaughtSegment) controlTick += D;
        this.fareCaught += 1;
      }
      this.fareDodges += 1;
    }
    if (pl.fair) this.fair!.onDepart(pl.fair, pl.city, this.t, [...this.byCity.get(pl.city)!.values()].map((m) => m.key));
    pl.actions?.push(this.t);
    pl.trip = { id, from: pl.city, to, departTick: this.t, arriveTick, controlTick, fareCaughtSegment, vehicle, km: d, hv: c.hv, plan };
    pl.trips += 1;
    return true;
  }

  private control(pl: Player): void {
    if (this.o.adr023) return this.controlAdr023(pl);
    const trip = pl.trip!;
    const cargo = this.cargo(pl);
    if (Object.keys(cargo).length === 0) return;
    const policeAvg = (this.police(trip.from) + this.police(trip.to)) / 2;
    const b = bust(this.p, cargo, policeAvg, this.levelSchmuggel(pl));
    pl.busts += 1;
    const expectedSale = trip.plan?.expectedRevenue ?? b.cargoBaseValue;
    let tryBribe = false;
    if (pl.profile.bribe === 'always') tryBribe = true;
    else if (pl.profile.bribe === 'ev') tryBribe = -b.bribeCost - (1 - b.bribeChance) * (expectedSale + b.fine) > -(expectedSale + b.fine);
    if (tryBribe && pl.cash >= b.bribeCost) {
      pl.cash -= b.bribeCost;
      this.book(pl, 'bribe', b.bribeCost);
      if (uniform(this.o.seed, this.t, `bribe/${trip.id}`) < b.bribeChance) {
        pl.bribesOk += 1;
        return;
      }
    }
    // Kooperieren bzw. Bestechung gescheitert: Beschlagnahme + Strafe (F-TRV-06)
    const share = this.o.confiscationShare ?? 1;
    pl.confiscatedCt += Math.round(b.cargoBaseValue * share);
    if (share >= 1) pl.lots.clear();
    else for (const lots of pl.lots.values()) for (const lot of lots) lot.q0 = Math.floor(lot.q0 * (1 - share));
    const fine = Math.ceil(b.fine * share);
    const paid = Math.min(pl.cash, fine);
    pl.cash -= paid;
    this.book(pl, 'fine', paid);
    pl.debt += fine - paid;
    this.addHeat(pl, trip.to, (H) => Math.min(this.p.heat.max, H + this.p.travel.heat_on_bust));
    if (pl.trip) pl.trip.plan = null;
  }

  /**
   * F-TRV-06 (ADR-023): Ware + gesamtes mitgeführtes Schwarzgeld werden beschlagnahmt, keine Strafe/Schuld.
   * Bestechung nur aus mitgeführtem Bargeld. [Annahme] Kontrolle nur mit Ladung (wie F-TRV-04: ohne Ware keine Folge).
   */
  private controlAdr023(pl: Player): void {
    const trip = pl.trip!;
    const cargo = this.cargo(pl);
    if (Object.keys(cargo).length === 0) return;
    const policeAvg = (this.police(trip.from) + this.police(trip.to)) / 2;
    const b = bust(this.p, cargo, policeAvg, this.levelSchmuggel(pl));
    pl.busts += 1;
    const atStake = (trip.plan?.expectedRevenue ?? b.cargoBaseValue) + pl.cash;
    let tryBribe = false;
    if (pl.cash >= b.bribeCost) {
      if (pl.profile.bribe === 'always') tryBribe = true;
      // EV: Bestechen kostet C_b sicher; bei Misserfolg ist zusätzlich der Rest weg
      else if (pl.profile.bribe === 'ev') tryBribe = b.bribeCost + (1 - b.bribeChance) * (atStake - b.bribeCost) < atStake;
    }
    const nwBefore = this.networth(pl);
    if (tryBribe) {
      pl.cash -= b.bribeCost;
      this.book(pl, 'bribe', b.bribeCost);
      if (uniform(this.o.seed, this.t, `bribe/${trip.id}`) < b.bribeChance) {
        pl.bribesOk += 1;
        return;
      }
    }
    const cashLost = pl.cash;
    pl.confiscatedCt += b.cargoBaseValue;
    pl.lots.clear();
    pl.confiscatedCashCt += pl.cash;
    this.book(pl, 'confiscation', pl.cash);
    pl.cash = 0;
    pl.lastConfiscationTick = this.t;
    pl.bustLog.push({ t: this.t, goodsCt: b.cargoBaseValue, cashCt: cashLost, nwBefore, nwAfter: this.networth(pl), vehicle: trip.vehicle ?? pl.active, bribeFailed: tryBribe });
    this.addHeat(pl, trip.to, (H) => Math.min(this.p.heat.max, H + this.p.travel.heat_on_bust));
    if (pl.trip) pl.trip.plan = null;
  }

  // ---------------------------------------------------------------- Geldwäsche (ADR-023, F-ML-07…09)
  /**
   * Wäscht bis zu `amount` Schwarzgeld über die angegebene Stufe. Gibt die Gutschrift zurück.
   * W0-Kurs: U(seed, t, `gamble/<spieler>/<n>`, 0) mit fortlaufendem n je Spieler.
   */
  wash(pl: Player, tierKey: string, amount: number): number {
    const t = tiers(this.p)[tierKey];
    if (!t || amount <= 0) return 0;
    const day = Math.floor(this.t / this.tpd);
    if (pl.washDay !== day) {
      pl.washDay = day;
      pl.washUsedToday.clear();
    }
    const used = pl.washUsedToday.get(tierKey) ?? 0;
    const lFin = this.levelFinanzen(pl);
    const u = t.rate === undefined ? uniform(this.o.seed, this.t, `gamble/${pl.id}/${pl.washOps + 1}`, 0) : 0;
    const r = washTier(this.p, tierKey, Math.min(amount, pl.cash), lFin, used, u);
    if (r.accepted <= 0) return 0;
    pl.washOps += 1;
    pl.washUsedToday.set(tierKey, used + r.accepted);
    pl.cash -= r.accepted;
    pl.bank += r.credit;
    this.book(pl, 'washFee', r.accepted - r.credit);
    pl.washedCt += r.accepted;
    pl.xpFinanzen += xpFinanzen(this.p, r.accepted);
    if (t.papers_probability_per_day) pl.w4Credits.push([this.t, r.credit]);
    for (const L of [2, 10, 15]) if (this.levelFinanzen(pl) >= L && pl.milestones[`finanzen:${L}`] === undefined) pl.milestones[`finanzen:${L}`] = this.t;
    return r.credit;
  }

  /** Verfügbare Stufen nach Finanzen-Level, sortiert nach erwartetem Kurs (absteigend). */
  washOptions(pl: Player): string[] {
    const lFin = this.levelFinanzen(pl);
    return Object.entries(tiers(this.p))
      .filter(([, t]) => lFin >= t.min_level)
      .sort((a, b) => expectedRate(b[1]) - expectedRate(a[1]))
      .map(([k]) => k);
  }

  /** F-ML-09: „Papers“ einmal täglich je Spieler mit W4-Gutschriften im Rückblick. */
  private papersDaily(): void {
    for (const [key, t] of Object.entries(tiers(this.p))) {
      if (!t.papers_probability_per_day) continue;
      const look = t.papers_lookback_ticks ?? 4320;
      for (const pl of this.players) {
        pl.w4Credits = pl.w4Credits.filter(([tick]) => this.t - tick < look);
        if (!pl.w4Credits.length) continue;
        if (uniform(this.o.seed, this.t, `papers/${key}/${pl.id}`) >= t.papers_probability_per_day) continue;
        const sum = pl.w4Credits.reduce((a, [, c]) => a + c, 0);
        const take = Math.min(pl.bank, papersConfiscation(this.p, sum));
        pl.bank -= take;
        this.book(pl, 'papers', take);
        pl.papersHits += 1;
      }
    }
  }

  /** F-ML-10: Kredithai. Waffen nicht simuliert (= 0). */
  private loanSharkCheck(pl: Player): void {
    if (!this.o.loanShark || !this.p.loan_shark) return;
    const k = this.p.loan_shark;
    if (!loanSharkEligible(this.p, pl.vehicles.length, 0, pl.cash, pl.bank, pl.debt > 0)) return;
    if (pl.lots.size > 0) return; // [Annahme] Spieler mit Ware verkauft zuerst
    if (this.o.loanAfterConfiscation && this.t - pl.lastConfiscationTick > 7 * this.tpd) return;
    if (this.o.loanToBank) pl.bank += k.amount;
    else pl.cash += k.amount;
    pl.debt += loanSharkRepayTotal(this.p);
    this.book(pl, 'loan', k.amount);
    pl.loans += 1;
  }

  private arrive(pl: Player): void {
    const trip = pl.trip!;
    if (Object.keys(this.cargo(pl)).length > 0) pl.xpSchmuggel += xpSchmuggel(this.p, trip.km, trip.hv);
    pl.city = trip.to;
    pl.plan = trip.plan;
    pl.trip = null;
  }

  private book(pl: Player, cat: keyof Ledger, amount: number): void {
    pl.ledger[cat] += amount;
    this.ledger[cat] += amount;
  }

  // ---------------------------------------------------------------- Aktivität
  isOnline(pl: Player): boolean {
    const day = Math.floor(this.t / this.tpd);
    if (pl.sessionsDay !== day) {
      pl.sessionsDay = day;
      pl.sessions = [];
      if (pl.profile.pattern) pl.sessions = patternSessions(pl.profile.pattern, day, this.tpd, (k) => uniform(this.o.seed, day, `pattern/${pl.id}`, k));
      else for (let k = 0; k < pl.profile.sessionsPerDay; k++) {
        const start = day * this.tpd + Math.floor(uniform(this.o.seed, day, `session/${pl.id}`, k) * (this.tpd - pl.profile.sessionTicks));
        pl.sessions.push([start, start + pl.profile.sessionTicks]);
      }
    }
    return pl.sessions.some(([a, b]) => this.t >= a && this.t < b);
  }

  // ---------------------------------------------------------------- Tick
  moneySupply(): number {
    let m = 0;
    for (const pl of this.players) m += pl.cash + pl.bank;
    return m;
  }

  tick(): void {
    const before = this.moneySupply();
    const ledgerBefore = { ...this.ledger };
    this.tickMarkets();
    // Schritt 3: Reisen (Kontrollen beim vorab gewürfelten Tick, dann Ankünfte)
    for (const pl of this.players) {
      if (!pl.trip) continue;
      if (pl.trip.controlTick !== null && pl.trip.controlTick <= this.t) {
        pl.trip.controlTick = null;
        this.control(pl);
      }
      if (pl.trip && pl.trip.arriveTick <= this.t) this.arrive(pl);
    }
    // Schritte 4–6 (Betriebe, Geldwäsche, Clans): nicht simuliert.
    // Spieleraktionen (zwischen Ticks, hier am Tick-Ende in zufälliger Reihenfolge)
    const order = this.players.map((pl, i) => [uniform(this.o.seed, this.t, `order/${i}`), pl] as const).sort((a, b) => a[0] - b[0]);
    this.onlineNow = 0;
    for (const [, pl] of order) {
      const online = this.isOnline(pl);
      if (online) this.onlineNow++;
      if (pl.trip || !online) continue;
      this.safetyNet(pl);
      if (this.o.adr023) this.loanSharkCheck(pl);
      decide(this, pl);
    }
    if (this.o.wealthSink && (this.t + 1) % this.tpd === 0) this.orgCosts();
    if (this.o.adr023 && this.o.laundering && (this.t + 1) % this.tpd === 0) this.papersDaily();
    this.checkInvariants(before, ledgerBefore);
    this.t += 1;
  }

  /** [Design] F-PRG-01: K_Tag = r · max(0, NW − NW₀), zuerst vom Bargeld; Rest wird nicht gestundet. */
  private orgCosts(): void {
    const { org_cost_rate_per_day: r, org_cost_threshold_ct: nw0 } = this.pr.progression;
    for (const pl of this.players) {
      const due = Math.ceil(r * Math.max(0, this.networth(pl) - nw0));
      const paid = Math.min(this.liquid(pl), due);
      if (paid <= 0) continue;
      this.pay(pl, paid);
      this.book(pl, 'orgCost', paid);
    }
  }

  private safetyNet(pl: Player): void {
    if (!this.o.safetyNet) return;
    const day = Math.floor(this.t / this.tpd);
    const sn = this.pr.safety_net;
    if (pl.cash + this.goodsValue(pl) < sn.min_cash_threshold_ct && day - pl.lastLoanDay >= sn.cooldown_days) {
      pl.cash += sn.start_loan_ct;
      pl.debt += sn.start_loan_ct;
      this.book(pl, 'loan', sn.start_loan_ct);
      pl.lastLoanDay = day;
    }
  }

  /** I-1 Geldbilanz, I-4 keine negativen Bestände/Bargeld, Preise in Grenzen. */
  private checkInvariants(before: number, ledgerBefore: Ledger): void {
    if (this.invariantViolations.length > 20) return;
    let faucets = 0;
    let sinks = 0;
    for (const k of FAUCETS) faucets += this.ledger[k] - ledgerBefore[k];
    for (const k of SINKS) sinks += this.ledger[k] - ledgerBefore[k];
    // Schuldentilgung bewegt Bargeld ohne Quelle/Senke → separat erfassen
    const after = this.moneySupply();
    if (after - before !== faucets - sinks) this.invariantViolations.push(`I-1 Tick ${this.t}: ΔM=${after - before}, Quellen−Senken=${faucets - sinks}`);
    for (const pl of this.players) {
      if (pl.cash < 0 || !Number.isSafeInteger(pl.cash)) this.invariantViolations.push(`I-4 Tick ${this.t}: Bargeld ${pl.id}=${pl.cash}`);
      if (pl.bank < 0 || !Number.isSafeInteger(pl.bank)) this.invariantViolations.push(`I-4 Tick ${this.t}: Konto ${pl.id}=${pl.bank}`);
    }
    for (const m of this.markets.values()) {
      if (!(m.S >= this.p.economy.min_stock - 1e-9)) this.invariantViolations.push(`I-4 Tick ${this.t}: Bestand ${m.key}=${m.S}`);
    }
  }

  /** Für Metriken: Tagesweise Marktkennzahlen zurücksetzen. */
  takeDayMarketStats(): Array<{ key: string; priceRatio: number; scarceShare: number; volumeCt: number }> {
    const out = [];
    for (const m of this.markets.values()) {
      out.push({ key: m.key, priceRatio: m.dayTicks ? m.dayPriceSum / m.dayTicks : 1, scarceShare: m.dayTicks ? m.dayScarceTicks / m.dayTicks : 0, volumeCt: m.dayVolumeCt });
      m.dayPriceSum = 0;
      m.dayScarceTicks = 0;
      m.dayTicks = 0;
      m.dayVolumeCt = 0;
    }
    return out;
  }

  /** Erwarteter Erlös einer Ware am Zielmarkt beim aktuellen Zustand (für Bots). */
  quoteSell(pl: Player, city: string, good: string, q: number): number {
    const m = this.market(city, good);
    if (!m || q <= 0) return 0;
    return sellRevenue(this.p, city, good, this.marketState(m), q, this.levelHandel(pl)).revenue;
  }

  /**
   * T-802: Erlös bzw. Kosten, wie der Spieler sie erwartet. Vor Ort genau; mit fairInfo in Fernstädten
   * skaliert mit P̂ / P (Schätzung aus Ruf, Tendenz, Erinnerung). [Annahme] Die Markttiefe (Slippage) ist bekannt.
   */
  expectedSell(pl: Player, city: string, good: string, q: number): { value: number; src: EstSource; level: number } {
    const v = this.quoteSell(pl, city, good, q);
    if (!this.fair || !pl.fair || city === pl.city) return { value: v, src: 'local', level: -1 };
    const est = this.fair.estimate(pl.fair, city, good, this.t, this.tpd);
    return { value: Math.floor((v * est.P) / this.price(this.market(city, good)!)), src: est.src, level: est.level };
  }

  /**
   * T-802 Sensitivität `fairCliche`: Ohne Erinnerung an den Markt kommen nur Klischee-Städte in Frage
   * (Einkauf in „billig/spottbillig“, Verkauf in „teuer/sündhaft“). Vor Ort ist alles erlaubt.
   */
  fairAllows(pl: Player, from: string, to: string, good: string): boolean {
    if (!this.o.fairCliche || !this.fair || !pl.fair) return true;
    const known = (c: string) => c === pl.city || pl.fair!.memory.has(`${c}/${good}`);
    const cls = (c: string) => this.fair!.repClass(c, good);
    if (!known(from) && !['billig', 'spottbillig'].includes(cls(from) ?? '')) return false;
    if (!known(to) && !['teuer', 'suendhaft'].includes(cls(to) ?? '')) return false;
    return true;
  }

  expectedBuy(pl: Player, city: string, good: string, q: number): number | null {
    const v = this.quoteBuy(pl, city, good, q);
    if (v === null || !this.fair || !pl.fair || city === pl.city) return v;
    const est = this.fair.estimate(pl.fair, city, good, this.t, this.tpd);
    return Math.ceil((v * est.P) / this.price(this.market(city, good)!));
  }

  quoteBuy(pl: Player, city: string, good: string, q: number): number | null {
    const m = this.market(city, good);
    if (!m || q <= 0) return null;
    try {
      return buyCost(this.p, city, good, this.marketState(m), q, this.levelHandel(pl)).cost;
    } catch {
      return null;
    }
  }

  travelCost(pl: Player, from: string, to: string): { cost: number; ticks: number } {
    const d = distance(this.p, from, to);
    if (pl.active) return { cost: fuelCost(this.p, d, pl.active, from), ticks: travelTicks(this.p, d, this.p.vehicles[pl.active]!.speed) };
    const T = travelTicks(this.p, d, this.p.travel.train_speed);
    if (this.dodging(pl)) {
      // Bots rechnen mit der erwarteten Verspätung: D · P(mindestens ein Segment erwischt)
      const n = Math.ceil(d / this.p.travel.segment_km - 1e-9);
      return { cost: 0, ticks: T + (this.o.fareDodgeDelay ?? 0) * (1 - (1 - this.o.fareDodgeQ!) ** n) };
    }
    return { cost: this.trainFare(pl, d), ticks: T };
  }

  /** F-TRV-07: fährt der Spieler (Bahn) schwarz? Bots tun es immer, solange sie dürfen. */
  dodging(pl: Player): boolean {
    return this.o.fareDodgeQ !== undefined && this.levelSchmuggel(pl) < (this.o.fareDodgeLevel ?? 5);
  }

  /** Bahnpreis; T-802 Hebel (d): Einsteigertarif bis Schmuggel-Level 3; F-TRV-07: Schwarzfahrer zahlen nichts. */
  trainFare(pl: Player, d: number): number {
    if (this.dodging(pl)) return 0;
    const c = trainCost(this.p, d);
    const f = this.o.trainBeginnerFactor;
    return f === undefined || this.levelSchmuggel(pl) >= (this.o.trainBeginnerLevel ?? 3) ? c : Math.ceil(c * f);
  }

  /** Die n nächsten Erdstädte nach Distanz. */
  nearest(city: string, n: number): string[] {
    return this.cities.filter((c) => c !== city).sort((a, b) => distance(this.p, city, a) - distance(this.p, city, b) || a.localeCompare(b)).slice(0, n);
  }

  /** Für Bots: Kontrollwahrscheinlichkeit und Strafe einer geplanten Ladung. */
  quoteRisk(pl: Player, from: string, to: string, cargo: Record<string, number>): { pTotal: number; fine: number; baseValue: number } {
    const hide = pl.active ? this.p.vehicles[pl.active]!.hide : 0;
    const c = controlProbability(this.p, from, to, cargo, this.heatOf(pl, from), hide, this.levelSchmuggel(pl), this.policeOf());
    const b = bust(this.p, cargo, c.policeAvg, this.levelSchmuggel(pl));
    return { pTotal: c.pTotal, fine: b.fine, baseValue: b.cargoBaseValue };
  }

  /** F-NPC-04: Tageskennzahlen aus Spieleraktionen (Ziel-Verfügbarkeit PvP nicht simuliert). */
  handoverMetrics(topRoutes: string[], peakOnline: number) {
    const win = 1008;
    let competed = 0;
    for (const rk of topRoutes) {
      const sellers = this.routeSellers.get(rk);
      let n = 0;
      if (sellers) for (const t of sellers.values()) if (this.t - t < win) n++;
      if (n >= 2) competed++;
    }
    let active = 0;
    for (const m of this.markets.values()) if (this.t - (this.marketLastTx.get(m.key) ?? -1e9) < this.tpd) active++;
    return { routeCompetition: competed / topRoutes.length, marketActivity: active / this.markets.size, peakOnline };
  }

  ceil(x: number): number {
    return ceilCt(x);
  }
}

/**
 * T-802 (b): Online-Intervalle [a, b) eines Tages für ein Aktivitätsmuster (Ticks, Tag beginnt 00:00).
 * [Annahme] Uhrzeiten und Längen nach fairness.md/T-802-Auftrag; Wochenende = Tag 5 und 6 jeder Woche.
 */
export function patternSessions(pattern: NonNullable<BotProfile['pattern']>, day: number, tpd: number, u: (k: number) => number): Array<[number, number]> {
  const d0 = day * tpd;
  const h = tpd / 24;
  const span = (lo: number, hi: number, k: number) => lo + Math.floor(u(k) * (hi - lo + 1));
  /** Block [start, start + len) mit `breaks` zufälligen Pausen von 2–6 Ticks, auf den Tag begrenzt */
  const block = (start: number, len: number, breaks: number, k0: number): Array<[number, number]> => {
    const a = Math.max(0, start);
    const b = Math.min(tpd, start + len);
    const cuts = Array.from({ length: breaks }, (_, i) => a + Math.floor(u(k0 + i) * (b - a))).sort((x, y) => x - y);
    const out: Array<[number, number]> = [];
    let cur = a;
    cuts.forEach((c, i) => {
      if (c > cur) out.push([d0 + cur, d0 + c]);
      cur = Math.max(cur, c + span(2, 6, k0 + 10 + i));
    });
    if (b > cur) out.push([d0 + cur, d0 + b]);
    return out;
  };
  const weekend = day % 7 >= 5;
  switch (pattern) {
    case 'always':
      return [[d0, d0 + tpd]];
    case 'sleep': {
      // ≈ 17 h online (15–20 h): Schlaf 4–6 h ab zufälliger Uhrzeit, dazu 3 kurze Pausen (20–60 min)
      const sleep = span(4 * h, 6 * h, 0);
      const s = span(0, tpd - sleep, 1);
      return [...block(0, s, 1, 2), ...block(s + sleep, tpd - s - sleep, 2, 4)];
    }
    case 'heavy':
      // Wochenende: ab 8–9 Uhr 14–16 h mit 2 Pausen; werktags: ab 18–19 Uhr 4–6 h
      return weekend ? block(span(8 * h, 9 * h, 0), span(14 * h, 16 * h, 1), 2, 2) : block(span(18 * h, 19 * h, 0), span(4 * h, 6 * h, 1), 1, 2);
    case 'shift': {
      // Schicht wechselt wöchentlich: früh (6–14), spät (14–22), nacht (22–6, Schlaf 7–15)
      const shift = Math.floor(day / 7) % 3;
      if (weekend) return block(shift === 2 ? span(15 * h, 16 * h, 0) : span(8 * h, 9 * h, 0), span(12 * h, 14 * h, 1), 2, 2);
      const start = shift === 0 ? span(15 * h, 16 * h, 0) : shift === 1 ? span(8 * h, 9 * h, 0) : span(16 * h, 17 * h, 0);
      return block(start, span(4 * h, 6 * h, 1), 1, 2);
    }
  }
}
