import { describe, expect, it } from 'vitest';
import { assetValue, loanSharkRepayTotal, netWorth } from '../../src/domain/index.js';
import { parseGameParameters } from '../../src/config/parameters.js';
import { golden, PARAMETERS_TOML } from './golden.js';

const p = parseGameParameters(PARAMETERS_TOML);
const ex = (id: string) => golden.examples[id] as Record<string, number>;

describe('net worth (F-GLB-03, T-304)', () => {
  it('EX-GLB-02: cash, bank, two vehicles, goods at base price, per-capita clan treasury', () => {
    const assetsCt = assetValue(p, { vehicles: ['kleinwagen', 'transporter'], equipment: [] });
    expect(assetsCt).toBe(p.vehicles.kleinwagen!.price + p.vehicles.transporter!.price);
    const nw = netWorth(p, {
      cash: 500_000n,
      bank: 2_000_000n,
      assetsCt,
      goods: { kokain: 40 },
      clanTreasury: 30_000_000n,
      clanMembers: 12,
    });
    expect(nw).toBe(BigInt(ex('EX-GLB-02').NW!));
  });

  it('EX-GLB-03: an open loan-shark loan is subtracted, net worth may be negative', () => {
    const e = ex('EX-GLB-03');
    const rest = loanSharkRepayTotal(p);
    expect(rest).toBe(BigInt(e.rest!));
    const car = assetValue(p, { vehicles: ['kleinwagen'], equipment: [] });
    expect(netWorth(p, { cash: 5_000n, bank: 0n, assetsCt: car, goods: {}, loanRest: rest })).toBe(
      BigInt(e.NW_car!),
    );
    const none = netWorth(p, { cash: 5_000n, bank: 0n, assetsCt: 0n, goods: {}, loanRest: rest });
    expect(none).toBe(BigInt(e.NW_none!));
    expect(none).toBeLessThan(0n);
  });

  it('weapons and armor count at their purchase price; unknown keys are rejected', () => {
    const [w] = Object.keys(p.weapons);
    const [a] = Object.keys(p.armor);
    expect(
      assetValue(p, {
        vehicles: [],
        equipment: [
          { slot: 'WEAPON', key: w! },
          { slot: 'ARMOR', key: a! },
        ],
      }),
    ).toBe(p.weapons[w!]!.price + p.armor[a!]!.price);
    expect(() => assetValue(p, { vehicles: ['ufo'], equipment: [] })).toThrow(RangeError);
    expect(() => assetValue(p, { vehicles: [], equipment: [{ slot: 'ARMOR', key: w! }] })).toThrow(
      RangeError,
    );
    expect(() => netWorth(p, { cash: 0n, bank: 0n, assetsCt: 0n, goods: { atlantis: 1 } })).toThrow(
      RangeError,
    );
  });

  it('without a clan the treasury share is 0; it is floored to whole cents per member', () => {
    const base = { cash: 1n, bank: 2n, assetsCt: 3n, goods: {} };
    expect(netWorth(p, base)).toBe(6n);
    const s = p.clans.networth_treasury_share;
    expect(netWorth(p, { ...base, clanTreasury: 100n, clanMembers: 3 })).toBe(
      6n + BigInt(Math.floor((s * 100) / 3 + 1e-9)),
    );
    // A clan with no members (cannot happen, but must not divide by zero) counts as one member.
    expect(netWorth(p, { ...base, clanTreasury: 10n, clanMembers: 0 })).toBe(
      6n + BigInt(Math.floor(s * 10 + 1e-9)),
    );
  });
});
