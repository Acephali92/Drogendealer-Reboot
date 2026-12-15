/** Reference values exported from docs/game-design/tools/verify.py (scripts/export-golden-vectors.py). */
import { readFileSync } from 'node:fs';

export interface GoldenRngRow {
  seed: string;
  tick: number;
  entity: string;
  k: number;
  uniform: number;
  normal: number;
}

export interface GoldenVectors {
  sources: Record<string, string>;
  examples: Record<string, Record<string, unknown>>;
  parameters: Record<string, unknown>;
  rng: GoldenRngRow[];
  formulas: GoldenFormulas;
}

export const golden: GoldenVectors = JSON.parse(
  readFileSync(new URL('../golden/golden-vectors.json', import.meta.url), 'utf8'),
);

export const PARAMETERS_TOML = readFileSync(
  new URL('../../../docs/game-design/parameters.toml', import.meta.url),
  'utf8',
);

/** Asserts that `actual` rounds to the verify.py example value `expected` with `digits` decimals. */
export function roundsTo(actual: number, expected: unknown, digits: number): boolean {
  return typeof expected === 'number' && Math.abs(actual - expected) <= 0.5 * 10 ** -digits + 1e-9;
}

/** Relative closeness for unrounded float formulas (pow/exp/log may differ by a few ULP across runtimes). */
export function close(actual: number, expected: number, rel = 1e-12): boolean {
  return Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected));
}

export interface GoldenMarket {
  city: string;
  good: string;
  demand: number;
  supply_level: number;
  ref_stock: number;
  target_stock: number;
  equilibrium_price: number;
  price_K: number;
  max_order: number;
  events: Record<string, { ref_stock: number; target_stock: number; shocked: number }>;
  prices: Array<{ S: number; x: number; ev_d: number; price: number }>;
  buy: Array<{ S: number; q: number; L: number; x: number; ev_d: number; cost: number; S_after: number }>;
  sell: Array<{ S: number; q: number; L: number; x: number; ev_d: number; revenue: number; S_after: number }>;
}

export interface GoldenTickSnapshot {
  tick: number;
  stock: number;
  noise: number;
  event: string | null;
  left: number;
  price: number;
}

export interface GoldenFormulas {
  markets: GoldenMarket[];
  price_integral: Array<{
    eps: number;
    K: number;
    a: number;
    b: number;
    pmin: number;
    pmax: number;
    value: number;
  }>;
  spread: Array<{ L: number; spread: number }>;
  spoiled_quantity: Array<{ good: string; q0: number; dt: number; q: number }>;
  trade_heat: Array<{ good: string; H: number; value: number; heat: number }>;
  carry_capacity: Array<{ vehicle: string | null; capacity: number }>;
  pick_event: Array<{ u: number; event: string | null }>;
  half_life: Array<{ lambda: number; ticks: number }>;
  stock_after: Array<{ S0: number; S_target: number; ticks: number; S: number }>;
  laundering: GoldenLaundering;
  travel: GoldenTravel;
  calendar: GoldenCalendar;
  /** F-CTY-01 piecewise per Berlin day with π_eff (T-133), verify.py heat_decay_calendar. */
  heat_calendar?: Array<{
    epochMs: number;
    city: string;
    H: number;
    from: number;
    to: number;
    value: number;
  }>;
  ticks: {
    seed: string;
    count: number;
    markets: Array<{ city: string; good: string; initial_stock: number; snapshots: GoldenTickSnapshot[] }>;
  };
}

export const formulas = golden.formulas;

export interface GoldenLaundering {
  gambling: Array<{
    x: number;
    L: number;
    used: number;
    u: number;
    cap: number;
    accepted: number;
    rate: number;
    credit: number;
  }>;
  tiers: Array<{
    tier: string;
    x: number;
    L: number;
    used: number;
    accepted: number;
    credit: number;
    reason: string;
  }>;
  tiers_available: Record<string, string[]>;
  papers: Array<{ credits: number; p_day: number; p_year: number; confiscated: number }>;
  loan_repay_total: number;
  loan_repay: Array<{
    revenue: number;
    outstanding_before: number;
    repay: number;
    to_player: number;
    outstanding: number;
  }>;
  loan_eligible: Array<{
    vehicles: number;
    weapons: number;
    cash: number;
    bank: number;
    open: boolean;
    eligible: boolean;
  }>;
  bust: Array<{
    cargo: Record<string, number>;
    police: number;
    L: number;
    cash: number;
    cargo_base_value: number;
    confiscated_cash: number;
    bribe_cost: number;
    bribe_possible: boolean;
    bribe_chance: number;
    cash_after_bribe_success: number | null;
  }>;
  risk_over: Array<{ p: number; ticks: number; value: number }>;
  level: Array<{ xp: number; level: number; xp_for_level: number }>;
  xp_finanzen: Array<{ washed: number; xp: number }>;
  xp_handel: Array<{ volume: number; xp: number }>;
}

export interface GoldenTravel {
  routes: Array<{
    a: string;
    b: string;
    d: number;
    train: { ticks: number; cost: number };
    vehicles: Record<string, { ticks: number; fuel_a: number; fuel_b: number }>;
  }>;
  cargo_heat: Array<{ cargo: Record<string, number>; hv: number; g: number }>;
  control: Array<{
    a: string;
    b: string;
    cargo: Record<string, number>;
    H: number;
    hide: number;
    L: number;
    n: number;
    police_avg: number;
    hv: number;
    g: number;
    p_seg: number;
    p_total: number;
  }>;
  police_pressure: Array<{ police: number; H: number; value: number }>;
  heat_decay: Array<{ city: string; H: number; ticks: number; value: number }>;
  xp_schmuggel: Array<{ km: number; hv: number; xp: number }>;
}

export interface GoldenCalendarFactors {
  date: string;
  city: string;
  demand: Record<string, number>;
  police: number;
  police_eff: number;
}

export interface GoldenCalendar {
  easter: Array<{ year: number; date: string }>;
  active_days: { years: [number, number]; events: Record<string, string[]> };
  factors: GoldenCalendarFactors[];
  synthetic: { events: Record<string, unknown>; factors: GoldenCalendarFactors[] };
}
