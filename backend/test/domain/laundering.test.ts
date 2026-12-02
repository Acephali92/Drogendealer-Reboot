import { describe, expect, it } from 'vitest';
import {
  bust,
  gambling,
  gamblingRate,
  level,
  loanSharkEligible,
  loanSharkRepay,
  loanSharkRepayTotal,
  papersEvent,
  riskOverPeriod,
  tiersAvailable,
  tierWash,
  uniform,
  xpForLevel,
  xpGain,
  type FixedTier,
} from '../../src/domain/index.js';
import { parseGameParameters } from '../../src/config/parameters.js';
import { close, formulas, golden, PARAMETERS_TOML, roundsTo } from './golden.js';

const p = parseGameParameters(PARAMETERS_TOML);
const ex = (id: string) => golden.examples[id] as Record<string, number | string | boolean>;
const L = formulas.laundering;
const REASON = {
  'Level zu niedrig': 'level_too_low',
  'unter Mindestbetrag': 'below_min_amount',
  ok: 'ok',
} as const;

describe('laundering examples (EX-ML-03, 05…08, verify.py)', () => {
  it('EX-ML-03: strawman takes at most the daily cap', () => {
    const r = tierWash(p, 'strawman', 1_500_000n, 2);
    expect(r).toMatchObject({ status: 'ok', accepted: BigInt(ex('EX-ML-03').accepted as number) });
    expect(r.credit).toBe(BigInt(ex('EX-ML-03').credit as number));
  });

  it('EX-ML-05: gambling with the test vector U(demo-server, 1, gamble/p1/1, 0)', () => {
    const e = ex('EX-ML-05');
    const u = uniform('demo-server', 1, 'gamble/p1/1', 0);
    expect(roundsTo(u, e.U, 6)).toBe(true);
    const g0 = gambling(p, 150_000n, 0, 0n, u);
    expect(roundsTo(g0.rate, e.rate, 6)).toBe(true);
    expect(g0.cap).toBe(BigInt(e.cap_L0 as number));
    expect(g0.credit).toBe(BigInt(e.credit as number));
    const g5 = gambling(p, 1_000_000n, 5, 0n, u);
    expect(g5.cap).toBe(BigInt(e.cap_L5 as number));
    expect(g5.accepted).toBe(BigInt(e.accepted_L5 as number));
    expect(gamblingRate(p, 0)).toBe(e.rate_min);
  });

  it('EX-ML-06: tiers unlock with the Finanzen level; minimum amounts', () => {
    const e = ex('EX-ML-06');
    for (const lvl of [0, 2, 10, 15]) expect(tiersAvailable(p, lvl).join(',')).toBe(e[`L${lvl}`]);
    expect(tierWash(p, 'shell', 100_000_000n, 10).credit).toBe(BigInt(e.shell_1m as number));
    expect(tierWash(p, 'shell', 5_000_000n, 10).status).toBe('below_min_amount');
    expect(tierWash(p, 'foundation', 500_000_000n, 15).credit).toBe(BigInt(e.foundation_5m as number));
    expect(tierWash(p, 'foundation', 500_000_000n, 12).status).toBe('level_too_low');
  });

  it('EX-ML-07: "Papers"', () => {
    const e = ex('EX-ML-07');
    const r = papersEvent(p, 950_000_000n);
    expect(r.pDay).toBe(e.p_day);
    expect(roundsTo(r.pYear, e.p_year, 4)).toBe(true);
    expect(r.confiscated).toBe(BigInt(e.confiscated as number));
  });

  it('EX-ML-08: loan shark eligibility and repayment', () => {
    const e = ex('EX-ML-08');
    const base = { vehicles: 1, weapons: 0, cash: 15_000n, bank: 0n, openLoan: false };
    expect(loanSharkEligible(p, base)).toBe(e.eligible_ok);
    expect(loanSharkEligible(p, { ...base, vehicles: 2 })).toBe(e.eligible_2_vehicles);
    expect(loanSharkEligible(p, { ...base, weapons: 1 })).toBe(e.eligible_weapon);
    expect(loanSharkEligible(p, { ...base, bank: 10_000n })).toBe(e.eligible_rich);
    expect(p.loan_shark.amount).toBe(BigInt(e.amount as number));
    const r = loanSharkRepay(p, 100_000n, loanSharkRepayTotal(p));
    expect(r).toEqual({
      repay: BigInt(e.repay as number),
      toPlayer: BigInt(e.to_player as number),
      outstanding: BigInt(e.outstanding as number),
    });
  });

  it('EX-TRV-03: control with bribe option (F-TRV-06)', () => {
    const e = ex('EX-TRV-03');
    const police = (p.city.rotterdam!.police + p.city.muenchen!.police) / 2;
    const low = bust(p, { kokain: 200 }, police, 4, 500_000n);
    const high = bust(p, { kokain: 200 }, police, 4, 2_000_000n);
    expect(low.cargoBaseValue).toBe(BigInt(e.cargo_base_value as number));
    expect(low.bribeCost).toBe(BigInt(e.bribe_cost as number));
    expect(roundsTo(low.bribeChance, e.bribe_chance, 4)).toBe(true);
    expect(low.bribePossible).toBe(e.bribe_possible_500k);
    expect(low.confiscatedCash).toBe(BigInt(e.confiscated_cash_500k as number));
    expect(high.bribePossible).toBe(e.bribe_possible_2m);
    expect(high.cashAfterBribeSuccess).toBe(BigInt(e.cash_after_bribe_2m as number));
  });

  it('EX-PRF-01/02: level curve and Finanzen/Handel XP', () => {
    const e1 = ex('EX-PRF-01');
    expect(level(p, 2500)).toBe(e1.L_2500);
    expect(level(p, 9999)).toBe(e1.L_9999);
    expect(xpForLevel(p, 10)).toBe(e1.XP_L10);
    expect(xpForLevel(p, 20)).toBe(e1.XP_L20);
    expect(xpGain(p, { field: 'finanzen', washedCt: 864_000n })).toBe(ex('EX-PRF-02').finanzen);
    expect(xpGain(p, { field: 'handel', volumeCt: 1_126_303n })).toBe(ex('EX-PRF-02').handel);
  });
});

describe('laundering formulas against unrounded verify.py values', () => {
  it(`gambling (${L.gambling.length} cases, exact cents)`, () => {
    for (const r of L.gambling) {
      const g = gambling(p, BigInt(r.x), r.L, BigInt(r.used), r.u);
      expect([g.cap, g.accepted, g.credit]).toEqual([BigInt(r.cap), BigInt(r.accepted), BigInt(r.credit)]);
      expect(close(g.rate, r.rate)).toBe(true);
      expect(g.rate).toBeGreaterThan(0);
      expect(g.rate).toBeLessThanOrEqual(1);
    }
  });

  it(`fixed tiers W1/W3/W4 (${L.tiers.length} cases)`, () => {
    for (const r of L.tiers) {
      const t = tierWash(p, r.tier as FixedTier, BigInt(r.x), r.L, BigInt(r.used));
      expect(t.status).toBe(REASON[r.reason as keyof typeof REASON]);
      expect([t.accepted, t.credit]).toEqual([BigInt(r.accepted), BigInt(r.credit)]);
      expect(t.credit).toBeLessThanOrEqual(t.accepted);
    }
    for (const [lvl, tiers] of Object.entries(L.tiers_available)) {
      expect(tiersAvailable(p, Number(lvl))).toEqual(tiers);
    }
  });

  it('papers, loan shark, risk over time, levels and XP', () => {
    for (const r of L.papers)
      expect(papersEvent(p, BigInt(r.credits)).confiscated).toBe(BigInt(r.confiscated));
    expect(loanSharkRepayTotal(p)).toBe(BigInt(L.loan_repay_total));
    for (const r of L.loan_repay) {
      expect(loanSharkRepay(p, BigInt(r.revenue), BigInt(r.outstanding_before))).toEqual({
        repay: BigInt(r.repay),
        toPlayer: BigInt(r.to_player),
        outstanding: BigInt(r.outstanding),
      });
    }
    for (const r of L.loan_eligible) {
      const s = {
        vehicles: r.vehicles,
        weapons: r.weapons,
        cash: BigInt(r.cash),
        bank: BigInt(r.bank),
        openLoan: r.open,
      };
      expect(loanSharkEligible(p, s)).toBe(r.eligible);
    }
    for (const r of L.risk_over) expect(close(riskOverPeriod(p, r.p, r.ticks), r.value)).toBe(true);
    for (const r of L.level) {
      expect(level(p, r.xp)).toBe(r.level);
      expect(xpForLevel(p, Math.min(r.xp, 20))).toBe(r.xp_for_level);
    }
    for (const r of L.xp_finanzen)
      expect(xpGain(p, { field: 'finanzen', washedCt: BigInt(r.washed) })).toBe(r.xp);
    for (const r of L.xp_handel)
      expect(xpGain(p, { field: 'handel', volumeCt: BigInt(r.volume) })).toBe(r.xp);
  });

  it(`controls (${L.bust.length} cases)`, () => {
    for (const r of L.bust) {
      const b = bust(p, r.cargo, r.police, r.L, BigInt(r.cash));
      expect(b.cargoBaseValue).toBe(BigInt(r.cargo_base_value));
      expect(b.bribeCost).toBe(BigInt(r.bribe_cost));
      expect(b.bribePossible).toBe(r.bribe_possible);
      expect(close(b.bribeChance, r.bribe_chance)).toBe(true);
      expect(b.confiscatedCash).toBe(BigInt(r.confiscated_cash));
      expect(b.cashAfterBribeSuccess).toBe(
        r.cash_after_bribe_success === null ? null : BigInt(r.cash_after_bribe_success),
      );
    }
  });

  it('rejects invalid input', () => {
    expect(() => level(p, -1)).toThrow(RangeError);
    expect(() => bust(p, { zucker: 1 }, 0.5, 0, 0n)).toThrow(RangeError);
  });
});
