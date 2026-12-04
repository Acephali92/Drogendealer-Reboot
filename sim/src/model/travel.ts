/**
 * ÜBERGANGS-Formelschicht (ADR-012): Städte, Reisen, Kontrollen nach Agent 2
 * (cities.md F-CTY-01…03, travel.md F-TRV-01…06), Progression (professions.md F-PRF-01/02).
 */
import * as L from '../../../backend/src/domain/laundering.js';
import * as PRF from '../../../backend/src/domain/professions.js';
import type { GameParameters } from '../../../backend/src/domain/parameters/schema.js';
import { domainParams, type Params } from '../params.js';
import { ceilCt, clamp, EPS, gp, loc, ticksPerHour } from './economy.js';
import { bonus } from './trade.js';

/** F-CTY-01: H_{t+n} = H_t · (1 − δ_0 · (1 − d · Polizei))^n. */
export function heatDecay(p: Params, H: number, cid: string, ticks = 1, policeOverride?: number): number {
  const police = policeOverride ?? loc(p, cid).c.police;
  const delta = p.heat.decay_base * (1 - p.heat.police_decay_damping * police);
  return H * (1 - delta) ** ticks;
}

/** F-CTY-02: Fahndungsdruck Π = Polizei · (1 + H/100). */
export function policePressure(police: number, H: number): number {
  return police * (1 + H / 100);
}

export type Availability = 'knapp' | 'gering' | 'normal' | 'gut' | 'reichlich';

/** F-CTY-03: Verfügbarkeitsstufe aus v = S / S_ref. */
export function availability(S: number, sRef: number): Availability {
  const v = S / sRef;
  if (v < 0.5) return 'knapp';
  if (v < 0.8) return 'gering';
  if (v <= 1.25) return 'normal';
  if (v <= 2.0) return 'gut';
  return 'reichlich';
}

const distCache = new WeakMap<Params, Map<string, Map<string, number>>>();

export function distance(p: Params, a: string, b: string): number {
  let byP = distCache.get(p);
  if (!byP) distCache.set(p, (byP = new Map()));
  let row = byP.get(a);
  if (!row) byP.set(a, (row = new Map()));
  const hit = row.get(b);
  if (hit !== undefined) return hit;
  const key = [a, b].sort().join('-');
  const d = p.distances[key] ?? (p.space_distances as Record<string, number> | undefined)?.[key];
  if (d === undefined) throw new Error(`Keine Distanz: ${key}`);
  row.set(b, d);
  return d;
}

/** F-TRV-01: T = ⌈d / v · Ticks_pro_Stunde⌉. */
export function travelTicks(p: Params, d: number, speed: number): number {
  return Math.ceil((d / speed) * ticksPerHour(p) - EPS);
}

/** F-TRV-02: Kosten = ⌈d · Verbrauch / 100 · Treibstoffpreis_Start⌉. */
export function fuelCost(p: Params, d: number, vehicle: string, start: string): number {
  const v = p.vehicles[vehicle]!;
  return ceilCt(((d * v.consumption) / 100) * p.city[start]!.fuel_price);
}

/** F-TRV-03: Bahnticket = ⌈d · Preis_pro_km⌉ (nur Rucksack). */
export function trainCost(p: Params, d: number): number {
  return ceilCt(d * p.travel.train_price_per_km);
}

/** F-TRV-05: hv = Σ q · P_base · h / 100 000;  g = 1 + hv / (hv + hv_½). */
export function cargoHeat(p: Params, cargo: Record<string, number>): { hv: number; g: number } {
  let hv = 0;
  for (const [g, q] of Object.entries(cargo)) hv += q * p.goods[g]!.base_price * p.goods[g]!.heat;
  hv /= 100_000;
  return { hv, g: 1 + hv / (hv + p.travel.cargo_heat_half) };
}

export interface ControlInfo {
  n: number;
  policeAvg: number;
  hv: number;
  g: number;
  pSeg: number;
  pTotal: number;
}

/** F-TRV-04: p_seg = min(p_max, c_0 · Π_avg · g · (1 − hide) · (1 − Bonus)); p = 1 − (1 − p_seg)^n. */
export function controlProbability(
  p: Params,
  a: string,
  b: string,
  cargo: Record<string, number>,
  H: number,
  hide: number,
  lSchmuggel: number,
  policeOf: (cid: string) => number = (cid) => p.city[cid]!.police,
): ControlInfo {
  const d = distance(p, a, b);
  const n = Math.ceil(d / p.travel.segment_km - EPS);
  const policeAvg = (policeOf(a) + policeOf(b)) / 2;
  const { hv, g } = cargoHeat(p, cargo);
  const pSeg = Math.min(
    p.travel.control_segment_max,
    p.travel.control_base * policePressure(policeAvg, H) * g * (1 - hide) * (1 - bonus(p, 'schmuggel_control_reduction', lSchmuggel)),
  );
  return { n, policeAvg, hv, g, pSeg, pTotal: 1 - (1 - pSeg) ** n };
}

/**
 * F-TRV-06: Bestechungskosten und -chance. Vor ADR-023 zusätzlich Strafe (`travel.fine_rate`);
 * mit ADR-023 (T-120) gibt es keine Strafe mehr, dafür wird mitgeführtes Bargeld beschlagnahmt.
 */
export function bust(p: Params, cargo: Record<string, number>, police: number, lSchmuggel: number, cashBlack = 0) {
  // ADR-023 (T-121): Domain-bust; vor ADR-023 zusätzlich Strafe aus `travel.fine_rate` (nur alte Parameterstände)
  const b = L.bust(domainParams<GameParameters>(p), cargo, police, lSchmuggel, BigInt(cashBlack));
  const V = Number(b.cargoBaseValue);
  return {
    cargoBaseValue: V,
    fine: p.travel.fine_rate === undefined ? 0 : ceilCt(p.travel.fine_rate * V),
    confiscatedCash: Number(b.confiscatedCash),
    bribePossible: b.bribePossible,
    cashAfterBribeSuccess: b.cashAfterBribeSuccess === null ? null : Number(b.cashAfterBribeSuccess),
    bribeCost: Number(b.bribeCost),
    bribeChance: b.bribeChance,
  };
}

/** F-PRF-01: L = min(L_max, ⌊√(XP / k)⌋) (Domain, T-121). */
export const level = (p: Params, xp: number) => PRF.level(gp(p), Math.floor(xp));

export const xpForLevel = (p: Params, L: number) => PRF.xpForLevel(gp(p), L);

/** F-PRF-02 (Handel, Schmuggel, Finanzen), Domain xpGain. */
export const xpHandel = (p: Params, volumeCt: number) => PRF.xpGain(gp(p), { field: 'handel', volumeCt: BigInt(volumeCt) });

export const xpSchmuggel = (p: Params, km: number, hv: number) => PRF.xpGain(gp(p), { field: 'schmuggel', km, hv });

export const xpFinanzen = (p: Params, washedCt: number) => PRF.xpGain(gp(p), { field: 'finanzen', washedCt: BigInt(washedCt) });
