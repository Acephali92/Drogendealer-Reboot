/**
 * Abweichung der lokalen Uhr von der Serveruhr (T-807a).
 *
 * Jede API-Antwort trägt einen `Date`-Header (Sekundengenauigkeit). Daraus merken wir uns den Versatz,
 * damit Clients mit falsch gehender Uhr die Taktgrenze trotzdem richtig treffen. Ohne lesbaren Header
 * (z. B. API auf fremdem Origin ohne `Access-Control-Expose-Headers: Date`) bleibt der Versatz 0.
 */
let offsetMs = 0;

/** Merkt sich den Versatz aus einem `Date`-Header; ungültige Werte werden ignoriert. */
export function noteServerDate(header: string | null | undefined, receivedAt = Date.now()) {
  if (!header) return;
  const server = Date.parse(header);
  if (!Number.isFinite(server)) return;
  offsetMs = server - receivedAt;
}

/** Geschätzte Serverzeit in ms. */
export const serverNow = (local = Date.now()) => local + offsetMs;

/** Nur für Tests. */
export function resetServerOffset() {
  offsetMs = 0;
}
