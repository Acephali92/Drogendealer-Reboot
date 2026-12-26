import { describe, expect, it } from 'vitest';
import {
  electionCandidates,
  electionResult,
  noConfidence,
  noConfidenceNeeded,
  pateInactive,
  rankAtLeast,
  type ClanMemberInfo,
} from '../../src/domain/index.js';
import { parseGameParameters } from '../../src/config/parameters.js';
import { golden, PARAMETERS_TOML } from './golden.js';

const p = parseGameParameters(PARAMETERS_TOML);
const ex = (id: string) => golden.examples[id] as Record<string, string | number | boolean>;

/** CLAN_DEMO from verify.py (EX-CLN-05). */
const DEMO: ClanMemberInfo[] = [
  { id: 'A', rank: 'CONSIGLIERE', tenure: 3_000 },
  { id: 'B', rank: 'CAPO', tenure: 2_000 },
  { id: 'C', rank: 'CAPO', tenure: 500 },
  { id: 'D', rank: 'SOLDIER', tenure: 5_000 },
  { id: 'E', rank: 'SOLDIER', tenure: 300 },
  { id: 'F', rank: 'ASSOCIATE', tenure: 50 },
];

describe('election of a new godfather (F-CLN-08, T-309)', () => {
  it('EX-CLN-05: candidates, majority, tie, no votes, single member', () => {
    const e = ex('EX-CLN-05');
    expect(
      electionCandidates(p, DEMO)
        .map((m) => m.id)
        .join(''),
    ).toBe(e.candidates);
    expect(electionResult(p, DEMO, { A: 'B', B: 'B', C: 'A', D: 'A', E: 'B', F: 'A' })).toBe(e.majority);
    expect(electionResult(p, DEMO, { A: 'A', B: 'B' })).toBe(e.tie);
    expect(electionResult(p, DEMO, {})).toBe(e.no_votes);
    expect(electionResult(p, [{ id: 'D', rank: 'SOLDIER', tenure: 5_000 }], {})).toBe(e.single);
  });

  it('falls back to SOLDIER and then to everyone; a deposed godfather only if nobody else is left', () => {
    const young = DEMO.map((m) => ({ ...m, tenure: 10 }));
    expect(electionCandidates(p, young).map((m) => m.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
    const associates: ClanMemberInfo[] = [
      { id: 'X', rank: 'ASSOCIATE', tenure: 1 },
      { id: 'Y', rank: 'ASSOCIATE', tenure: 2 },
    ];
    expect(electionCandidates(p, associates).map((m) => m.id)).toEqual(['X', 'Y']);
    const deposed = [{ ...DEMO[0]!, excluded: true }, ...DEMO.slice(1)];
    expect(electionCandidates(p, deposed).map((m) => m.id)).toEqual(['B']);
    expect(
      electionCandidates(p, [{ id: 'P', rank: 'CAPO', tenure: 9_000, excluded: true }]).map((m) => m.id),
    ).toEqual(['P']);
    // Votes of associates (not entitled) and votes for non-candidates do not count.
    expect(electionResult(p, DEMO, { F: 'B', E: 'C' })).toBe('A');
    expect(rankAtLeast(p, 'CAPO', 'SOLDIER')).toBe(true);
    expect(() => rankAtLeast(p, 'BOSS' as never, 'CAPO')).toThrow(RangeError);
  });
});

describe('return of the godfather during an inactivity election (F-CLN-08)', () => {
  it('EX-CLN-08: inactivity boundary; he keeps GODFATHER, is eligible and wins ties', () => {
    const e = ex('EX-CLN-08');
    const t = 5_000;
    const n = p.clans.inactive_pate_ticks;
    expect(pateInactive(p, t - n - 1, t)).toBe(e.inactive_3991);
    expect(pateInactive(p, t - n, t)).toBe(e.inactive_3992);
    const clan: ClanMemberInfo[] = [
      { id: 'P', rank: 'GODFATHER', tenure: 9_000 },
      { id: 'A', rank: 'CONSIGLIERE', tenure: 3_000 },
      { id: 'B', rank: 'CAPO', tenure: 2_000 },
      { id: 'D', rank: 'SOLDIER', tenure: 5_000 },
    ];
    expect(
      electionCandidates(p, clan)
        .map((m) => m.id)
        .join(''),
    ).toBe(e.candidates);
    expect(electionResult(p, clan, {})).toBe(e.no_votes);
    expect(electionResult(p, clan, { A: 'A', P: 'P' })).toBe(e.tie);
    expect(electionResult(p, clan, { A: 'A', B: 'A', D: 'P' })).toBe(e.majority);
    // Grace period: last seen in tick 1 000, godfather since tick 4 500 (start of office).
    expect(pateInactive(p, 1_000, t, 4_500)).toBe(e.grace_5000);
    let first = t;
    while (!pateInactive(p, 1_000, first, 4_500)) first++;
    expect(first).toBe(e.grace_first_inactive);
  });
});

describe('no-confidence vote (F-CLN-09)', () => {
  it('EX-CLN-06: quorum ⌈2n/3⌉ of the entitled voters without the godfather', () => {
    const e = ex('EX-CLN-06');
    const big: ClanMemberInfo[] = [
      { id: 'P', rank: 'GODFATHER', tenure: 9_000 },
      ...Array.from({ length: 14 }, (_, i): ClanMemberInfo => ({
        id: `S${String(i).padStart(2, '0')}`,
        rank: 'SOLDIER',
        tenure: 2_000,
      })),
    ];
    const yes = (n: number) => new Set(Array.from({ length: n }, (_, i) => `S${String(i).padStart(2, '0')}`));
    const nine = noConfidence(p, big, 'P', yes(9));
    expect([nine.eligible, nine.needed, nine.passed]).toEqual([e.eligible_14, e.needed_14, e.nine_yes]);
    expect(noConfidence(p, big, 'P', yes(10)).passed).toBe(e.ten_yes);
    const small: ClanMemberInfo[] = [
      { id: 'P', rank: 'GODFATHER', tenure: 9_000 },
      { id: 'X', rank: 'CAPO', tenure: 2_000 },
      { id: 'Y', rank: 'SOLDIER', tenure: 2_000 },
      { id: 'Z', rank: 'SOLDIER', tenure: 2_000 },
    ];
    const sm = noConfidence(p, small, 'P', new Set(['X', 'Y']));
    expect([sm.needed, sm.passed]).toEqual([e.needed_3, e.small_passed]);
  });

  it('is never passed without entitled voters (0 ≥ 0 would pass otherwise)', () => {
    expect(noConfidenceNeeded(p, 0)).toBe(0);
    const r = noConfidence(
      p,
      [
        { id: 'P', rank: 'GODFATHER', tenure: 1 },
        { id: 'F', rank: 'ASSOCIATE', tenure: 1 },
      ],
      'P',
      new Set(),
    );
    expect(r).toEqual({ eligible: 0, needed: 0, yes: 0, passed: false });
  });
});
