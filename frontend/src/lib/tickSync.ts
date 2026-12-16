/**
 * Nachladen im Takt (T-807a, Vorarbeit zu ADR-026 / T-807).
 *
 * Märkte, Ticker, Online-Zahl und Geldwäsche ändern sich nur an Taktgrenzen (oder durch eigene Aktionen,
 * die ihre Daten ohnehin direkt invalidieren). Statt sie in festen Abständen abzufragen, lädt der Client
 * sie einmal pro Takt, kurz nach der Taktgrenze der **Serveruhr**, mit zufälligem Versatz. So feuern
 * nicht alle Clients gleichzeitig und kein Client fragt in exakt gleichen Abständen.
 */

/** Zufälliger Versatz nach der Taktgrenze: 5–60 s, bei kurzen Takten (Mock, Zeitraffer) höchstens 10 % davon. */
export function tickJitterMs(tickMs: number, random: () => number = Math.random) {
  const hi = Math.min(60_000, tickMs * 0.1);
  const lo = Math.min(5_000, hi / 10);
  return Math.round(lo + random() * (hi - lo));
}

/** Kleinster Abstand zwischen zwei Nachladungen (Schutz gegen Schleifen bei verstellter Uhr). */
export const MIN_TICK_DELAY_MS = 1_000;

/**
 * Wartezeit bis zum Nachladen: bis zur nächsten Taktgrenze plus Versatz, höchstens ein Takt plus Versatz
 * (z. B. vor dem Weltbeginn, wenn `nextTickAt` weit in der Zukunft liegt). Ohne bekannte Taktgrenze: ein Takt.
 */
export function msUntilTickRefresh(
  nextTickAtMs: number | null,
  serverNowMs: number,
  tickMs: number,
  jitterMs: number,
) {
  if (nextTickAtMs === null) return tickMs + jitterMs;
  const untilBoundary = Math.min(nextTickAtMs - serverNowMs, tickMs);
  return Math.max(MIN_TICK_DELAY_MS, untilBoundary + jitterMs);
}

/** Abstand ±`spread` um `baseMs` (gleichverteilt), damit Abfragen nicht exakt periodisch sind. */
export function jittered(baseMs: number, spread = 0.2, random: () => number = Math.random) {
  return Math.round(baseMs * (1 - spread + 2 * spread * random()));
}
