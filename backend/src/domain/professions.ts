/**
 * Professions (docs/game-design/professions.md, F-PRF-01/02), T-121. Pure functions ported 1:1 from
 * docs/game-design/tools/verify.py. XP is stored per field; the level is always derived (§5).
 * The bonus function F-PRF-03 lives in trade.ts (`bonus`).
 */
import { ROUNDING_EPS } from './money.js';
import type { GameParameters } from './parameters/schema.js';

/** Integer square root ⌊√n⌋ for safe non-negative integers (exact, unlike Math.sqrt for large n). */
function isqrt(n: number): number {
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** F-PRF-01: L = min(L_max, ⌊√(XP / k)⌋). */
export function level(p: GameParameters, xp: number): number {
  if (!Number.isSafeInteger(xp) || xp < 0) throw new RangeError(`invalid xp ${xp}`);
  return Math.min(p.professions.level_max, isqrt(Math.floor(xp / p.professions.xp_per_level_k)));
}

/** F-PRF-01: XP(L) = k · L². */
export function xpForLevel(p: GameParameters, L: number): number {
  return p.professions.xp_per_level_k * L * L;
}

/** Inputs of F-PRF-02 per field. */
export type XpAction =
  | { readonly field: 'handel'; readonly volumeCt: bigint }
  | { readonly field: 'schmuggel'; readonly km: number; readonly hv: number }
  | { readonly field: 'gewalt'; readonly won: boolean }
  | { readonly field: 'produktion'; readonly units: number }
  | { readonly field: 'finanzen'; readonly washedCt: bigint };

/** F-PRF-02: XP gained by an action, always rounded down. */
export function xpGain(p: GameParameters, a: XpAction): number {
  const prf = p.professions;
  switch (a.field) {
    case 'handel':
      return Math.floor((Number(a.volumeCt) / 100) * prf.handel_xp_per_eur + ROUNDING_EPS);
    case 'schmuggel':
      return Math.floor(
        a.km * prf.schmuggel_xp_per_km + a.hv * prf.schmuggel_xp_per_cargo_heat + ROUNDING_EPS,
      );
    case 'gewalt':
      return a.won ? prf.gewalt_xp_win : prf.gewalt_xp_loss;
    case 'produktion':
      return Math.floor(a.units * prf.produktion_xp_per_unit + ROUNDING_EPS);
    case 'finanzen':
      return Math.floor((Number(a.washedCt) / 100) * prf.finanzen_xp_per_eur + ROUNDING_EPS);
  }
}
