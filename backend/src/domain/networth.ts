/**
 * F-GLB-03 – net worth (game design README §7, T-304). 1:1 from verify.py `networth`.
 *
 * NW = black money + white money + asset values + Σ q · P_base + ⌊s · clan treasury / members⌋ − remaining debt
 *
 * The same definition is used everywhere: newbie protection, wealth band (F-CMB-06), space unlock and the
 * ranking. Goods count at their base price (not the market price), so market moves do not make the status
 * flicker. NW can be negative while a loan-shark loan is open (debt trap B-14) and is shown that way.
 */
import { floorCt } from './money.js';
import type { GameParameters } from './parameters/schema.js';

export interface NetWorthInput {
  /** Carried cash (black money) and bank account (white money), in cents. */
  readonly cash: bigint;
  readonly bank: bigint;
  /** Asset values in cents (assetValue). */
  readonly assetsCt: bigint;
  /** Effective quantity per good key (after lazy spoilage). */
  readonly goods: Readonly<Record<string, number>>;
  /** Clan treasury black + white in cents and the clan's member count; 0 / 1 without a clan. */
  readonly clanTreasury?: bigint;
  readonly clanMembers?: number;
  /** Open rest of the loan-shark loan (K minus repayments so far), otherwise 0. */
  readonly loanRest?: bigint;
}

/** F-GLB-03, in cents. Same evaluation order as verify.py (floor_ct(s · treasury / members)). */
export function netWorth(p: GameParameters, x: NetWorthInput): bigint {
  const treasury = x.clanTreasury ?? 0n;
  const share = floorCt(
    (p.clans.networth_treasury_share * Number(treasury)) / Math.max(1, x.clanMembers ?? 1),
  );
  let goods = 0n;
  for (const [g, q] of Object.entries(x.goods)) {
    const good = p.goods[g];
    if (!good) throw new RangeError(`unknown good ${g}`);
    goods += BigInt(q) * good.base_price;
  }
  return x.cash + x.bank + x.assetsCt + goods + share - (x.loanRest ?? 0n);
}

export interface Assets {
  /** Vehicle type keys ([vehicles.*]), one entry per owned vehicle. */
  readonly vehicles: readonly string[];
  /** Owned weapons ([weapons.*]) and armor ([armor.*]), one entry per item. */
  readonly equipment: ReadonlyArray<{ readonly slot: 'WEAPON' | 'ARMOR'; readonly key: string }>;
}

/**
 * Asset values of F-GLB-03: purchase prices of vehicles, weapons and armor. Spaceships and businesses
 * (purchase price + upgrades) are added once they exist in the data model (T-5xx).
 */
export function assetValue(p: GameParameters, a: Assets): bigint {
  let sum = 0n;
  for (const v of a.vehicles) {
    const vehicle = p.vehicles[v];
    if (!vehicle) throw new RangeError(`unknown vehicle ${v}`);
    sum += vehicle.price;
  }
  for (const e of a.equipment) {
    const gear = (e.slot === 'WEAPON' ? p.weapons : p.armor)[e.key];
    if (!gear) throw new RangeError(`unknown ${e.slot.toLowerCase()} ${e.key}`);
    sum += gear.price;
  }
  return sum;
}
