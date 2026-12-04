/**
 * Lädt die Spielparameter (Single Source of Truth: docs/game-design/parameters.toml, Agent 2)
 * und die Vorschlagsparameter von Agent 5 (sim/proposals.toml).
 *
 * Werte werden NICHT im Code dupliziert (ADR-012, PROJECT.md §5).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';

export const SIM_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(SIM_ROOT, '..');
export const DEFAULT_PARAMS_PATH = resolve(REPO_ROOT, 'docs/game-design/parameters.toml');
export const DEFAULT_PROPOSALS_PATH = resolve(SIM_ROOT, 'proposals.toml');

export interface Good {
  name: string;
  realm: 'earth' | 'space';
  base_price: number;
  consumption: number;
  volatility: number;
  volume: number;
  spoil_rate: number;
  heat: number;
}

export interface City {
  name: string;
  pop: number;
  wealth: number;
  police: number;
  fuel_price: number;
  spaceport?: boolean;
  supply?: Record<string, number>;
  demand?: Record<string, number>;
}

export interface Vehicle {
  name: string;
  price: number;
  speed: number;
  consumption: number;
  capacity: number;
  hide: number;
}

export interface MarketEvent {
  name: string;
  probability: number;
  duration: number;
  stock_shock: number;
  supply_mult: number;
  demand_mult: number;
}

/** Ausschnitt aus parameters.toml, den die Simulation nutzt. Weitere Abschnitte bleiben untypisiert. */
export interface Params {
  /**
   * Pfade der in TOML ganzzahlig geschriebenen Werte (Geld in ct, Mengen). Die Simulation rechnet mit
   * number; die Domain (backend/src/domain, ADR-019) erwartet dort bigint. Siehe `domainParams`.
   */
  __bigint?: string[][];
  meta: { version: string; tick_minutes: number; ticks_per_day: number };
  player: { start_cash_black: number; start_cash_white: number; backpack_capacity: number };
  heat: { max: number; decay_base: number; police_decay_damping: number; trade_heat_per_keur: number };
  economy: {
    elasticity: number;
    wealth_price_exponent: number;
    cover_ticks: number;
    reversion_rate: number;
    noise_rho: number;
    price_min_factor: number;
    price_max_factor: number;
    min_stock: number;
  };
  cities: { demand_wealth_exponent: number };
  goods: Record<string, Good>;
  events: Record<string, MarketEvent>;
  city: Record<string, City>;
  distances: Record<string, number>;
  travel: {
    train_speed: number;
    train_price_per_km: number;
    segment_km: number;
    control_base: number;
    control_segment_max: number;
    cargo_heat_half: number;
    /** entfällt mit ADR-023 (T-120) */
    fine_rate?: number;
    heat_on_bust: number;
    bribe_cost_rate: number;
    bribe_base_success: number;
    bribe_police_penalty: number;
    bribe_success_min: number;
    bribe_success_max: number;
    debt_repayment_rate?: number;
    vehicle_resale_rate?: number;
  };
  vehicles: Record<string, Vehicle>;
  professions: Record<string, number | string[] | undefined> & {
    xp_per_level_k: number;
    level_max: number;
    handel_xp_per_eur: number;
    schmuggel_xp_per_km: number;
    schmuggel_xp_per_cargo_heat: number;
  };
  unlocks: Record<string, { field?: string; level?: number; level_sum?: number; white_cash?: number; networth?: number }>;
  trade: { spread_base: number; max_trade_share: number; slippage_tolerance?: number };
  bounds?: Record<string, [number, number]>;
  /** ADR-023 / T-120 (Agent 2, money-laundering.md F-ML-07…10). Optional, bis der PR in main ist. */
  laundering?: { tiers?: Record<string, WashTier> } & Record<string, unknown>;
  loan_shark?: LoanShark;
  [section: string]: unknown;
}

export interface WashTier {
  name: string;
  tier: number;
  min_level: number;
  /** W0 Glücksspiel: Kurs gleichverteilt in [rate_min, rate_max] */
  rate_min?: number;
  rate_max?: number;
  daily_cap_base?: number;
  daily_cap_per_level?: number;
  /** W1, W3, W4: Festkurs */
  rate?: number;
  daily_cap?: number;
  min_amount?: number;
  papers_probability_per_day?: number;
  papers_lookback_ticks?: number;
  papers_confiscation_rate?: number;
}

export interface LoanShark {
  name: string;
  amount: number;
  max_assets: number;
  max_vehicles: number;
  max_weapons: number;
  repayment_rate: number;
  repay_factor: number;
}

export interface LoadedToml<T> {
  data: T;
  path: string;
  sha256: string;
}

function loadToml<T>(path: string): LoadedToml<T> {
  const text = readFileSync(path, 'utf8');
  return {
    data: parse(text) as unknown as T,
    path,
    sha256: createHash('sha256').update(text).digest('hex'),
  };
}

/** Pfad: --params > ENV SIM_PARAMS > docs/game-design/parameters.toml */
export function resolveParamsPath(explicit?: string): string {
  return resolve(explicit ?? process.env.SIM_PARAMS ?? DEFAULT_PARAMS_PATH);
}

export function paramsAvailable(explicit?: string): boolean {
  return existsSync(resolveParamsPath(explicit));
}

export function loadParams(explicit?: string): LoadedToml<Params> {
  const path = resolveParamsPath(explicit);
  if (!existsSync(path)) {
    throw new Error(
      `parameters.toml nicht gefunden: ${path}\n` +
        'Die Datei gehört Agent 2 (docs/game-design/). Pfad per --params oder SIM_PARAMS setzen.',
    );
  }
  const loaded = loadToml<Params>(path);
  validate(loaded.data);
  loaded.data.__bigint = bigintPaths(parse(readFileSync(path, 'utf8'), { integersAsBigInt: true }));
  return loaded;
}

/** Alle Pfade, die smol-toml mit `integersAsBigInt` als bigint liefert (wie das Backend parst). */
function bigintPaths(raw: unknown, prefix: string[] = [], out: string[][] = []): string[][] {
  if (typeof raw === 'bigint') out.push(prefix);
  else if (raw !== null && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) bigintPaths(v, [...prefix, k], out);
  return out;
}

const domainCache = new WeakMap<object, unknown>();

/**
 * Sim-Parameter als Domain-Parameter mit bigint an den ganzzahligen Pfaden (wie
 * `parseGameParameters` im Backend). Overrides (`withOverride`) gelten mit, weil die Umwandlung
 * auf dem jeweiligen Objekt arbeitet. Ergebnis je Objekt gecacht.
 */
export function domainParams<T>(p: Params): T {
  const hit = domainCache.get(p);
  if (hit) return hit as T;
  const copy = structuredClone(p) as Record<string, unknown>;
  for (const path of p.__bigint ?? []) {
    let cur: Record<string, unknown> | undefined = copy;
    for (const k of path.slice(0, -1)) cur = cur?.[k] as Record<string, unknown> | undefined;
    const last = path[path.length - 1]!;
    const v = cur?.[last];
    if (typeof v !== 'number') continue;
    if (!Number.isSafeInteger(v)) throw new Error(`Parameter ${path.join('.')} ist in TOML ganzzahlig, Wert ${v} nicht (Override prüfen)`);
    cur![last] = BigInt(v);
  }
  domainCache.set(p, copy);
  return copy as T;
}

export function loadProposals(explicit?: string): LoadedToml<Proposals> {
  return loadToml<Proposals>(resolve(explicit ?? DEFAULT_PROPOSALS_PATH));
}

function validate(p: Params): void {
  const need = ['meta', 'player', 'heat', 'economy', 'cities', 'goods', 'events', 'city', 'distances', 'travel', 'vehicles', 'professions', 'trade'];
  for (const k of need) if (!(k in p)) throw new Error(`parameters.toml: Abschnitt [${k}] fehlt`);
  for (const [key, [lo, hi]] of Object.entries(p.bounds ?? {})) {
    const v = getPath(p, key);
    if (typeof v === 'number' && (v < lo || v > hi)) throw new Error(`parameters.toml: ${key}=${v} außerhalb [${lo}, ${hi}]`);
  }
}

export function getPath(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const part of dotted.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Setzt einen Wert per Punkt-Pfad (für --set key=value in Experimenten). Gibt eine Kopie zurück. */
export function withOverride<T>(obj: T, dotted: string, value: number | boolean | string): T {
  const copy = structuredClone(obj) as Record<string, unknown>;
  const parts = dotted.split('.');
  let cur: Record<string, unknown> = copy;
  for (const part of parts.slice(0, -1)) {
    if (typeof cur[part] !== 'object' || cur[part] === null) throw new Error(`Unbekannter Pfad: ${dotted}`);
    cur = cur[part] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1]!;
  if (!(last in cur)) throw new Error(`Unbekannter Schlüssel: ${dotted}`);
  cur[last] = value;
  return copy as T;
}

/** Vorschläge von Agent 5 (noch nicht in parameters.toml). Siehe sim/proposals.toml. */
export interface Proposals {
  meta: { version: string; status: string };
  economy_ext: {
    wealth_cycle_amplitude: number;
    wealth_cycle_period_days: number;
    crisis_probability_per_day: number;
    crisis_demand_mult: number;
    crisis_duration_days: [number, number];
    regional_noise_share: number;
    supply_response_rate: number;
    supply_response_min: number;
    supply_response_max: number;
    weekend_demand_mult: number;
    weekend_goods: string[];
  };
  npc_ext: {
    consumer_satisfaction_rate: number;
    consumer_scarcity_threshold: number;
    consumer_demand_min: number;
    consumer_demand_max: number;
    police_pressure_per_keur_day: number;
    police_pressure_max: number;
    police_pressure_decay: number;
  };
  safety_net: { start_loan_ct: number; min_cash_threshold_ct: number; cooldown_days: number };
  progression: { org_cost_rate_per_day: number; org_cost_threshold_ct: number; catchup_xp_bonus: number; growth_ranking_min_base_ct: number; prestige_base_ct: number };
}
