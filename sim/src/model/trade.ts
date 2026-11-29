/**
 * Handel F-TRD-01…06 und F-PRF-03 aus backend/src/domain (T-103, ADR-012).
 * Adapter wie economy.ts: Sim-Parametertyp rein, Cent-Beträge als number raus, Wohlstandsfaktor
 * F-ECO-10 über die Parametersicht `view`.
 */
import * as T from '../../../backend/src/domain/trade.js';
import type { Params } from '../params.js';
import { gp, type MarketMods, view } from './economy.js';

/** ∫_a^b clamp(K·S^-ε, pmin, pmax) dS (Teil von F-TRD-01). */
export const priceIntegral = T.priceIntegral;

/** F-PRF-03: Bonus = min(cap, rate · L). */
export function bonus(p: Params, name: string, L: number): number {
  if (typeof p.professions[name] !== 'number') throw new Error(`Unbekannter Bonus: ${name}`);
  return T.bonus(gp(p), name as T.ProfessionBonus, L);
}

/** F-TRD-03: s = s_base · (1 − Bonus_Handel(L)). */
export const spread = (p: Params, lHandel = 0) => T.spread(gp(p), lHandel);

export const maxOrder = (p: Params, S: number) => T.maxOrder(gp(p), S);

export interface MarketState {
  S: number;
  x: number;
  mods?: MarketMods;
}

/** F-TRD-01: C = ⌈(1 + s/2) · ∫_{S−q}^{S} P(σ) dσ⌉; neuer Bestand S − q. Ganzzahlige Menge 1 ≤ q ≤ maxOrder. */
export function buyCost(p: Params, cid: string, g: string, m: MarketState, q: number, lHandel = 0): { cost: number; S: number } {
  const r = T.buyCost(view(p, cid, m.mods), cid, g, m, q, lHandel);
  return { cost: Number(r.cost), S: r.S };
}

/** F-TRD-02: R = ⌊(1 − s/2) · ∫_{S}^{S+q} P(σ) dσ⌋; neuer Bestand S + q. */
export function sellRevenue(p: Params, cid: string, g: string, m: MarketState, q: number, lHandel = 0): { revenue: number; S: number } {
  const r = T.sellRevenue(view(p, cid, m.mods), cid, g, m, q, lHandel);
  return { revenue: Number(r.revenue), S: r.S };
}

/** F-TRD-04 */
export const spoiledQuantity = (p: Params, q0: number, g: string, dt: number) => T.spoiledQuantity(gp(p), q0, g, dt);
/** F-TRD-05 */
export const tradeHeat = (p: Params, H: number, valueCt: number, g: string) => T.tradeHeat(gp(p), H, valueCt, g);
/** F-TRD-06 */
export const carryCapacity = (p: Params, vehicle: string | null) => T.carryCapacity(gp(p), vehicle);
