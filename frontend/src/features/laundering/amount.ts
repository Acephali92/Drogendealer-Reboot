import { toCents } from '@/lib/money';

/** Höchster waschbarer Betrag in ganzen Euro: min(Bargeld, heute noch frei). */
export function maxLaunderEuros(cash: string, remainingToday: string): number {
  const c = toCents(cash);
  const r = toCents(remainingToday);
  const cents = c < r ? c : r;
  return Number((cents > 0n ? cents : 0n) / 100n);
}

/** Ganze Euro → Cent-String für die API. */
export const eurosToCents = (euros: number): string =>
  (BigInt(Math.max(0, Math.floor(euros))) * 100n).toString();

/** Geschätzte Gutschrift bei festem Kurs: ⌊x · rate⌋ (Cent). */
export const estimateCredit = (amountCents: string, rate: number): bigint =>
  BigInt(Math.floor(Number(toCents(amountCents)) * rate));

export const pct = (rate: number) => `${Math.round(rate * 100)}\u00a0%`;
