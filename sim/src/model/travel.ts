/**
 * Städte, Reisen, Kontrollen (cities.md F-CTY-01…03, travel.md F-TRV-01…06), Progression (F-PRF-01/02).
 * F-TRV-01…05 kommen aus backend/src/domain/travel.ts (T-202), F-TRV-06 und F-PRF aus laundering.ts /
 * professions.ts (T-121); dieses Modul ist dafür nur Adapter (ADR-012). Eigen bleiben F-CTY-01/03
 * (Heat-Abbau, Verfügbarkeitsstufe), die Distanz mit Cache inkl. Weltraum und die Sim-Erweiterung
 * NPC-4 (variable Polizeistärke) in `controlProbability`.
 */
import * as L from '../../../backend/src/domain/laundering.js';
import * as TRV from '../../../backend/src/domain/travel.js';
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

/** F-CTY-02: Fahndungsdruck Π = Polizei · (1 + H/100) (Domain). */
export const policePressure = TRV.policePressure;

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

const dp = (p: Params) => domainParams<GameParameters>(p);

/** F-TRV-01: T = ⌈d / v · Ticks_pro_Stunde⌉ (Domain). */
export const travelTicks = (p: Params, d: number, speed: number) => TRV.travelTicks(gp(p), d, speed);

/** F-TRV-02: Kosten = ⌈d · Verbrauch / 100 · Treibstoffpreis_Start⌉ (Domain, ct als number). */
export const fuelCost = (p: Params, d: number, vehicle: string, start: string) => Number(TRV.fuelCost(dp(p), d, vehicle, start));

/** F-TRV-03: Bahnticket = ⌈d · Preis_pro_km⌉ (Domain, ct als number). */
export const trainCost = (p: Params, d: number) => Number(TRV.trainCost(dp(p), d));

/** F-TRV-05: hv = Σ q · P_base · h / 100 000;  g = 1 + hv / (hv + hv_½) (Domain). */
export const cargoHeat = (p: Params, cargo: Record<string, number>) => TRV.cargoHeat(gp(p), cargo);

export interface ControlInfo {
  n: number;
  policeAvg: number;
  hv: number;
  g: number;
  pSeg: number;
  pTotal: number;
}

/**
 * F-TRV-04: p_seg = min(p_max, c_0 · Π_avg · g · (1 − hide) · (1 − Bonus)); p = 1 − (1 − p_seg)^n.
 * Ohne `policeOf` aus der Domain. Mit `policeOf` (Sim-Erweiterung NPC-4: Polizeistärke wächst mit dem
 * Handelsvolumen, `npcExt`) dieselbe Formel mit der übergebenen Polizeistärke – keine beschlossene Regel.
 */
export function controlProbability(
  p: Params,
  a: string,
  b: string,
  cargo: Record<string, number>,
  H: number,
  hide: number,
  lSchmuggel: number,
  policeOf?: (cid: string) => number,
): ControlInfo {
  if (!policeOf) return TRV.controlProbability(gp(p), a, b, cargo, H, hide, lSchmuggel);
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

/** F-TRV-04: Kontrollplan bei Abfahrt (Domain): erstes Segment j mit U(seed, t, trip/<id>, j) < p_seg, höchstens eine Kontrolle je Reise. */
export const firstControlSegment = TRV.firstControlSegment;
/** F-TRV-04: Kontrolle von Segment j bei t_dep + ⌈T · j / n⌉ (Domain). */
export const controlTick = TRV.controlTick;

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
