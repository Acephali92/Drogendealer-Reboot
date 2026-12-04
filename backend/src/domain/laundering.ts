/**
 * Money laundering, police controls and the loan shark (docs/game-design/money-laundering.md,
 * travel.md F-TRV-06, ADR-023), T-121. Pure functions ported 1:1 from
 * docs/game-design/tools/verify.py. Money is bigint cents (ADR-019): what the player receives is
 * rounded down, what is taken is rounded up (money.ts).
 *
 * Not included yet: laundering through businesses (W2, F-ML-01…04/06) – follows with the real estate
 * system (T-501).
 */
import { ceilCt, floorCt, roundHalfUp } from './money.js';
import type { GameParameters } from './parameters/schema.js';

const own = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/** Direct laundering tiers (W0, W1, W3, W4) as keys of [laundering.tiers]. */
export const LAUNDERING_TIERS = ['gambling', 'strawman', 'shell', 'foundation'] as const;
export type LaunderingTier = (typeof LAUNDERING_TIERS)[number];

/** F-ML-04: risk over n ticks p_n = 1 − (1 − p)^n (default: one day). */
export function riskOverPeriod(p: GameParameters, perTick: number, ticks = p.meta.ticks_per_day): number {
  return 1 - (1 - perTick) ** ticks;
}

/** F-ML-07 (a): gambling rate r = r_min + (r_max − r_min) · U for a uniform draw U ∈ [0, 1). */
export function gamblingRate(p: GameParameters, u: number): number {
  const t = p.laundering.tiers.gambling;
  return t.rate_min + (t.rate_max - t.rate_min) * u;
}

/** Daily cap of the gambling hall: cap = c_0 + c_L · L_Finanzen (F-ML-07). */
export function gamblingDailyCap(p: GameParameters, lFin: number): bigint {
  const t = p.laundering.tiers.gambling;
  return t.daily_cap_base + t.daily_cap_per_level * BigInt(lFin);
}

const clampAccepted = (x: bigint, cap: bigint, usedToday: bigint): bigint => {
  const free = cap - usedToday;
  const accepted = x < free ? x : free;
  return accepted > 0n ? accepted : 0n;
};

export interface GamblingResult {
  readonly cap: bigint;
  readonly accepted: bigint;
  readonly rate: number;
  readonly credit: bigint;
}

/** F-ML-07: gambling (W0): x' = min(x, cap − used today); credit = ⌊x' · r(U)⌋. */
export function gambling(
  p: GameParameters,
  x: bigint,
  lFin: number,
  usedToday: bigint,
  u: number,
): GamblingResult {
  const cap = gamblingDailyCap(p, lFin);
  const accepted = clampAccepted(x, cap, usedToday);
  const rate = gamblingRate(p, u);
  return { cap, accepted, rate, credit: floorCt(Number(accepted) * rate) };
}

/** F-ML-08 (a): tiers available at a Finanzen level, in tier order (W2 depends on owning a business). */
export function tiersAvailable(p: GameParameters, lFin: number): LaunderingTier[] {
  const tiers = p.laundering.tiers;
  return [...LAUNDERING_TIERS]
    .sort((a, b) => tiers[a].tier - tiers[b].tier)
    .filter((k) => lFin >= tiers[k].min_level);
}

export type FixedTier = Exclude<LaunderingTier, 'gambling'>;

export type TierWashResult =
  | { readonly status: 'ok'; readonly accepted: bigint; readonly rate: number; readonly credit: bigint }
  | { readonly status: 'level_too_low' | 'below_min_amount'; readonly accepted: 0n; readonly credit: 0n };

/**
 * F-ML-05 / F-ML-08: fixed-rate tiers W1 (strawman), W3 (shell), W4 (foundation): level, minimum amount,
 * daily cap; credit = ⌊x' · rate⌋. As tier_wash in verify.py.
 */
export function tierWash(
  p: GameParameters,
  tier: FixedTier,
  x: bigint,
  lFin: number,
  usedToday = 0n,
): TierWashResult {
  const t = p.laundering.tiers[tier];
  if (lFin < t.min_level) return { status: 'level_too_low', accepted: 0n, credit: 0n };
  const minAmount = 'min_amount' in t ? t.min_amount : 0n;
  if (x < minAmount) return { status: 'below_min_amount', accepted: 0n, credit: 0n };
  const accepted = clampAccepted(x, t.daily_cap, usedToday);
  return { status: 'ok', accepted, rate: t.rate, credit: floorCt(Number(accepted) * t.rate) };
}

/** F-ML-09: "Papers" (W4): daily probability and the confiscation ⌈r · W4 credits of the lookback⌉. */
export function papersEvent(p: GameParameters, creditsLookback: bigint) {
  const t = p.laundering.tiers.foundation;
  return {
    pDay: t.papers_probability_per_day,
    pYear: 1 - (1 - t.papers_probability_per_day) ** 365,
    confiscated: ceilCt(t.papers_confiscation_rate * Number(creditsLookback)),
  };
}

/** F-ML-10 (a): eligible if ≤ max_vehicles, ≤ max_weapons, cash + bank < max_assets and no open loan. */
export function loanSharkEligible(
  p: GameParameters,
  s: { vehicles: number; weapons: number; cash: bigint; bank: bigint; openLoan: boolean },
): boolean {
  const k = p.loan_shark;
  return (
    s.vehicles <= k.max_vehicles &&
    s.weapons <= k.max_weapons &&
    s.cash + s.bank < k.max_assets &&
    !s.openLoan
  );
}

/** F-ML-10: the amount to repay K = amount · repay_factor (commercially rounded, as verify.py EX-ML-08). */
export function loanSharkRepayTotal(p: GameParameters): bigint {
  return roundHalfUp(Number(p.loan_shark.amount) * p.loan_shark.repay_factor);
}

/** F-ML-10 (b): repayment = min(outstanding, ⌈r · revenue⌉); the player gets revenue − repayment. */
export function loanSharkRepay(p: GameParameters, revenue: bigint, outstanding: bigint) {
  const due = ceilCt(p.loan_shark.repayment_rate * Number(revenue));
  const repay = outstanding < due ? outstanding : due;
  return { repay, toPlayer: revenue - repay, outstanding: outstanding - repay };
}

/** Carried goods for a control: good key → quantity. */
export type Cargo = Readonly<Record<string, number>>;

/**
 * F-TRV-06 (ADR-023): a control confiscates all carried goods and all carried cash, no fine, no debt.
 * Bribery only from carried cash: cost C_b = ⌈r_bribe · V · (1 + π̄)⌉, success chance clamped.
 */
export function bust(p: GameParameters, cargo: Cargo, policeAvg: number, lSchmuggel: number, cash: bigint) {
  let cargoBaseValue = 0n;
  for (const [g, q] of Object.entries(cargo)) {
    if (!own(p.goods, g)) throw new RangeError(`unknown good: ${g}`);
    cargoBaseValue += BigInt(q) * (p.goods[g] as GameParameters['goods'][string]).base_price;
  }
  const tr = p.travel;
  const bribeCost = ceilCt(tr.bribe_cost_rate * Number(cargoBaseValue) * (1 + policeAvg));
  const chance =
    tr.bribe_base_success -
    tr.bribe_police_penalty * policeAvg +
    p.professions.schmuggel_bribe_bonus * lSchmuggel;
  const bribePossible = cash >= bribeCost;
  return {
    cargoBaseValue,
    confiscatedCash: cash,
    confiscatedGoods: { ...cargo },
    bribeCost,
    bribePossible,
    bribeChance: Math.max(tr.bribe_success_min, Math.min(tr.bribe_success_max, chance)),
    cashAfterBribeSuccess: bribePossible ? cash - bribeCost : null,
  };
}
