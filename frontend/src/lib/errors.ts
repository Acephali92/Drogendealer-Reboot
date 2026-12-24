import i18n from '@/i18n';
import { ApiError } from '@/api/client';

/** Übersetzt API-Fehlercodes in Klartext (i18n `errors.*`), sonst Servertext. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429 && e.retryAfterSeconds)
      return i18n.t('errors.RATE_LIMITED_WAIT', { seconds: e.retryAfterSeconds });
    const key = `errors.${e.code}`;
    if (i18n.exists(key)) return i18n.t(key);
    // Vertrag: 404 *_NOT_FOUND, 409 *_TAKEN
    if (e.code.endsWith('_NOT_FOUND')) return i18n.t('errors.NOT_FOUND');
    if (e.code.endsWith('_TAKEN')) return i18n.t('errors.TAKEN');
    return e.message || i18n.t('errors.generic');
  }
  return i18n.t('errors.generic');
}

/** Sekunden bis zum nächsten erlaubten Versuch, falls der Fehler ein 429 mit Wartezeit ist (T-804). */
export const retryAfterOf = (e: unknown) =>
  e instanceof ApiError && e.status === 429 ? (e.retryAfterSeconds ?? null) : null;
