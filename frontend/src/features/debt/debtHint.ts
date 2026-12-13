/**
 * Hinweis in der Schuldenfalle (T-130, B-14, PO 2026-12-12).
 * Keine Neustart-Funktion: Der Hinweis verweist nur auf „Konto löschen und neu registrieren“ (ADR-017).
 * Verbindliche Regel: F-ML-11 in docs/game-design/money-laundering.md (Agent 2).
 */
import type { Inventory, LoanShark } from '@/api/types';

/** Höchstens alle 7 Tage */
export const DEBT_HINT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEBT_HINT_VARIANTS = ['A', 'B'] as const;
export type DebtHintVariant = (typeof DEBT_HINT_VARIANTS)[number];

const storageKey = (playerId: string) => `dd-debt-hint:${playerId}`;

/**
 * Schuldenfalle laut Entwurf F-ML-11: offene Kredithai-Schuld, Vermögen unter der Kredithai-Schwelle,
 * in einer Stadt (nicht auf Reise oder in einer Kontrolle) und keine Ware mehr zum Verkaufen.
 */
export function isInDebtTrap(loanShark: LoanShark, inventory: Inventory): boolean {
  const c = loanShark.conditions;
  return (
    loanShark.openLoan !== null &&
    c.assets.ok &&
    c.inCity?.ok === true &&
    inventory.items.every((i) => i.quantity <= 0)
  );
}

/** Zeitpunkt der letzten Anzeige; null, wenn nie gezeigt oder der Speicher nicht lesbar ist. */
export function readLastShown(playerId: string): number | null {
  try {
    const raw = localStorage.getItem(storageKey(playerId));
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function writeLastShown(playerId: string, at: number): void {
  try {
    localStorage.setItem(storageKey(playerId), String(at));
  } catch {
    /* Privates Fenster oder blockierter Speicher: Hinweis erscheint dann ggf. erneut, mehr nicht. */
  }
}

export function isDue(lastShown: number | null, now: number): boolean {
  return lastShown === null || now - lastShown >= DEBT_HINT_INTERVAL_MS || now < lastShown;
}

export function pickVariant(random: () => number = Math.random): DebtHintVariant {
  return random() < 0.5 ? 'A' : 'B';
}
