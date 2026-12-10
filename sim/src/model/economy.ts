/**
 * Wirtschaftsformeln F-ECO-01…09 aus backend/src/domain (T-103, ADR-012).
 *
 * Diese Datei ist nur noch ein Adapter: Die Regeln selbst sind die reinen Domain-Funktionen von
 * Agent 3, getestet gegen verify.py. Der Adapter
 *  - nimmt den Sim-Parametertyp (`Params`, ganzzahlige TOML-Werte als number) entgegen; die Domain
 *    liest Geldfelder wie `base_price` über Number(…), beide Darstellungen sind also gleichwertig;
 *  - liefert Cent-Beträge als number (Domain: bigint, ADR-019), verlustfrei bis 9·10^15 ct;
 *  - setzt die Sim-Erweiterung F-ECO-10 (Wohlstandsfaktor `mods.wealth`, keine beschlossene Regel)
 *    auf, indem er der Domain eine Parametersicht mit W_eff = W · wealth übergibt.
 */
import * as D from '../../../backend/src/domain/economy.js';
import * as M from '../../../backend/src/domain/money.js';
import type { GameParameters } from '../../../backend/src/domain/parameters/schema.js';
import type { City, Params } from '../params.js';

export const EPS = M.ROUNDING_EPS;

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Spieler zahlt: aufrunden auf ganze Cent (Domain ceilCt, als number). */
export function ceilCt(x: number): number {
  return Number(M.ceilCt(x));
}

/** Spieler erhält: abrunden auf ganze Cent (Domain floorCt, als number). */
export function floorCt(x: number): number {
  return Number(M.floorCt(x));
}

export function roundHalfUp(x: number): number {
  return Number(M.roundHalfUp(x));
}

export function ticksPerHour(p: Params): number {
  return 60 / p.meta.tick_minutes;
}

/** Sim-Parameter als Domain-Parameter (gleiche Schlüssel; Geldfelder number statt bigint). */
export function gp(p: Params): GameParameters {
  return p as unknown as GameParameters;
}

/** Marktmodifikatoren: Ereignis-Multiplikatoren (Domain) plus Sim-Erweiterung F-ECO-10. */
export interface MarketMods {
  /** Ereignis-Nachfragemultiplikator M_d (F-ECO-09) × Erweiterungen (Krise, Wochenende, Kundenbindung) */
  demand?: number;
  /** Ereignis-Angebotsmultiplikator M_s (F-ECO-09) × Erweiterung Angebotsreaktion (F-ECO-13) */
  supply?: number;
  /** Wohlstandsfaktor (F-ECO-10, Erweiterung Agent 5), wirkt auf W */
  wealth?: number;
}

/** Parametersicht für die Domain: ohne Wohlstandsfaktor unverändert, sonst W_eff = W · wealth. */
export function view(p: Params, cid: string, mods?: MarketMods): GameParameters {
  const f = mods?.wealth;
  if (f === undefined || f === 1) return gp(p);
  if (Object.prototype.hasOwnProperty.call(p.city, cid)) {
    const c = p.city[cid]!;
    return gp({ ...p, city: { ...p.city, [cid]: { ...c, wealth: c.wealth * f } } });
  }
  const space = p.space_location as Record<string, City>;
  const c = space[cid]!;
  return gp({ ...p, space_location: { ...space, [cid]: { ...c, wealth: c.wealth * f } } } as Params);
}

export function loc(p: Params, cid: string): { c: City; realm: 'earth' | 'space' } {
  return D.loc(gp(p), cid) as unknown as { c: City; realm: 'earth' | 'space' };
}

export const multipliers = (p: Params, cid: string, g: string) => D.multipliers(gp(p), cid, g);
export const markets = (p: Params, realm: 'earth' | 'all' = 'earth') => D.markets(gp(p), realm);
export const equilibriumPrice = (p: Params, cid: string, g: string) => D.equilibriumPrice(gp(p), cid, g);

/** F-ECO-01: Nachfrage pro Tick D = pop · c · W^β · m_d · M_d. */
export const demand = (p: Params, cid: string, g: string, mods?: MarketMods) => D.demand(view(p, cid, mods), cid, g, mods);
/** F-ECO-02: Angebotsniveau A = pop · c · W^β · m_s (M_s wirkt erst in targetStock). */
export const supplyLevel = (p: Params, cid: string, g: string, mods?: MarketMods) => D.supplyLevel(view(p, cid, mods), cid, g);
/** F-ECO-03 (a): S_ref = D · cover. */
export const refStock = (p: Params, cid: string, g: string, mods?: MarketMods) => D.refStock(view(p, cid, mods), cid, g, mods);
/** F-ECO-03 (b): S_target = A · cover · M_s. */
export const targetStock = (p: Params, cid: string, g: string, mods?: MarketMods) => D.targetStock(view(p, cid, mods), cid, g, mods);
/** F-ECO-04 */
export const stockStep = (p: Params, S: number, sTarget: number) => D.stockStep(gp(p), S, sTarget);
export const stockAfter = (p: Params, s0: number, sTarget: number, ticks: number) => D.stockAfter(gp(p), s0, sTarget, ticks);
/** F-ECO-05 */
export const noiseStep = (p: Params, x: number, sigma: number, z: number) => D.noiseStep(gp(p), x, sigma, z);
export const priceBounds = (p: Params, g: string) => D.priceBounds(gp(p), g);
/** K aus F-ECO-06: P(S) = clamp(K · S^-ε). */
export const priceK = (p: Params, cid: string, g: string, x = 0, mods?: MarketMods) => D.priceK(view(p, cid, mods), cid, g, x, mods);
/** F-ECO-06: P = clamp(P_base · W^ω · (S_ref / S)^ε · e^x, P_min, P_max). */
export const marketPrice = (p: Params, cid: string, g: string, S: number, x = 0, mods?: MarketMods) =>
  D.marketPrice(view(p, cid, mods), cid, g, S, x, mods);
/** F-ECO-08 */
export const halfLife = D.halfLife;
/** F-ECO-09 */
export const pickEvent = (p: Params, u: number) => D.pickEvent(gp(p), u);
export const applyEventShock = (p: Params, S: number, ev: string) => D.applyEventShock(gp(p), S, ev);
