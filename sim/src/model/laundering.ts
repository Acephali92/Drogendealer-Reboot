/**
 * Geldwäsche-Stufen und Kredithai F-ML-07…10 (ADR-023) aus backend/src/domain/laundering.ts (T-121).
 *
 * Adapter wie economy.ts/trade.ts: Sim-Parameter rein (über `domainParams` mit bigint an den in TOML
 * ganzzahligen Pfaden, wie das Backend parst), Cent-Beträge als number raus.
 * Eigen bleibt nur `expectedRate`, eine Bot-Heuristik (keine Spielregel).
 * W2 (eigene Betriebe, F-ML-01…06) ist nicht abgebildet.
 */
import * as L from '../../../backend/src/domain/laundering.js';
import type { GameParameters } from '../../../backend/src/domain/parameters/schema.js';
import { domainParams, type LoanShark, type Params, type WashTier } from '../params.js';

const dp = (p: Params) => domainParams<GameParameters>(p);

export function tiers(p: Params): Record<string, WashTier> {
  const t = p.laundering?.tiers;
  if (!t) throw new Error('parameters.toml: [laundering.tiers.*] fehlt (T-120, Agent 2)');
  return t;
}

export function loanShark(p: Params): LoanShark {
  if (!p.loan_shark) throw new Error('parameters.toml: [loan_shark] fehlt (T-120, Agent 2)');
  return p.loan_shark;
}

export function hasAdr023(p: Params): boolean {
  return !!p.laundering?.tiers && !!p.loan_shark;
}

/** F-ML-07 (a): r = r_min + (r_max − r_min) · U. */
export const gamblingRate = (p: Params, u: number) => L.gamblingRate(dp(p), u);

/** Tageslimit einer Stufe (W0 wächst mit dem Finanzen-Level). */
export function dailyCap(p: Params, tier: string, lFin: number): number {
  if (tier === 'gambling') return Number(L.gamblingDailyCap(dp(p), lFin));
  return tiers(p)[tier]!.daily_cap!;
}

/** Erwarteter Kurs einer Stufe (Bot-Heuristik für die Reihenfolge, keine Spielregel). */
export function expectedRate(t: WashTier): number {
  return t.rate ?? (t.rate_min! + t.rate_max!) / 2;
}

/** F-ML-07/08: angenommener Betrag und Gutschrift. `u` nur für W0 (Glücksspiel). */
export function wash(p: Params, tier: string, x: number, lFin: number, usedToday: number, u: number): { accepted: number; credit: number; rate: number } {
  if (tier === 'gambling') {
    const r = L.gambling(dp(p), BigInt(x), lFin, BigInt(usedToday), u);
    return { accepted: Number(r.accepted), credit: Number(r.credit), rate: r.rate };
  }
  const r = L.tierWash(dp(p), tier as L.FixedTier, BigInt(x), lFin, BigInt(usedToday));
  return r.status === 'ok' ? { accepted: Number(r.accepted), credit: Number(r.credit), rate: r.rate } : { accepted: 0, credit: 0, rate: 0 };
}

/** F-ML-09: Beschlagnahme bei „Papers“ = ⌈r · Gutschriften im Rückblick⌉ (höchstens Kontostand, Aufrufer). */
export const papersConfiscation = (p: Params, creditsLookback: number) => Number(L.papersEvent(dp(p), BigInt(creditsLookback)).confiscated);

/** F-ML-10 (a). */
export function loanSharkEligible(p: Params, vehicles: number, weapons: number, cashBlack: number, cashWhite: number, openLoan: boolean): boolean {
  return L.loanSharkEligible(dp(p), { vehicles, weapons, cash: BigInt(cashBlack), bank: BigInt(cashWhite), openLoan });
}

/** F-ML-10: Rückzahlungsbetrag K = amount · repay_factor (kaufmännisch gerundet). */
export const loanSharkRepayTotal = (p: Params) => Number(L.loanSharkRepayTotal(dp(p)));

/** F-ML-10 (b): Tilgung = min(Rest, ⌈r · Erlös⌉). */
export const loanSharkRepay = (p: Params, revenue: number, outstanding: number) => Number(L.loanSharkRepay(dp(p), BigInt(revenue), BigInt(outstanding)).repay);
