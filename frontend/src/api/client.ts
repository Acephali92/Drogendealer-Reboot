import { useAuth } from '@/stores/auth';
import { noteServerDate } from '@/lib/serverTime';
import type { ApiErrorBody, AuthTokens } from './types';

export const API_BASE = (import.meta.env.VITE_API_URL ?? '/api/v1').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Fachliche Zusatzinfos (z. B. `total` bei PRICE_CHANGED, `maxOrder`, `owned`) */
    public details?: Record<string, unknown>,
    /** Bei 429 (T-804) und 409 mit Wartezeit (T-806): Sekunden bis zum nächsten erlaubten Versuch */
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Höchste Wartezeit, die das UI anzeigt (Schutz gegen unsinnige Werte). */
const MAX_RETRY_AFTER_S = 3600;

/**
 * Wartezeit bei 429 (T-804): zuerst `details.retryAfterSeconds`, sonst der Header `Retry-After`
 * (Sekunden oder HTTP-Datum). Ganze Sekunden, mindestens 1; ohne gültigen Wert `undefined`.
 */
export function retryAfterSeconds(
  details: Record<string, unknown> | undefined,
  header: string | null | undefined,
  now = Date.now(),
): number | undefined {
  let s = Number(details?.retryAfterSeconds);
  // 409 CHECKPOINT_RETRY_LATER (T-806) nennt zusätzlich den Zeitpunkt
  if (!Number.isFinite(s) && typeof details?.retryAt === 'string')
    s = (Date.parse(details.retryAt) - now) / 1000;
  if (!Number.isFinite(s) && header) {
    s = /^\s*\d+\s*$/.test(header) ? Number(header) : (Date.parse(header) - now) / 1000;
  }
  if (!Number.isFinite(s)) return undefined;
  return Math.min(MAX_RETRY_AFTER_S, Math.max(1, Math.ceil(s)));
}

interface RequestOptions {
  body?: unknown;
  /** Idempotency-Key für schreibende Spielzüge; wird bei Wiederholungen wiederverwendet. */
  idempotencyKey?: string;
  /** Kein Bearer, kein Auto-Refresh (Login, Registrierung, Refresh). */
  anonymous?: boolean;
  signal?: AbortSignal;
}

let refreshing: Promise<boolean> | null = null;

/** Tauscht den Refresh-Token gegen ein neues Paar (Rotation). Parallele Aufrufe teilen sich eine Anfrage. */
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  const { refreshToken } = useAuth.getState();
  if (!refreshToken) return Promise.resolve(false);
  refreshing = (async () => {
    try {
      const tokens = await raw<AuthTokens>('POST', '/auth/refresh', {
        body: { refreshToken },
        anonymous: true,
      });
      useAuth.getState().setSession(tokens);
      return true;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) useAuth.getState().clear();
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function raw<T>(method: Method, path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = useAuth.getState().accessToken;
  if (!opts.anonymous && token) headers.Authorization = `Bearer ${token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK_ERROR', 'Server nicht erreichbar.');
  }

  noteServerDate(res.headers?.get('Date'));
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    const details =
      err?.details && typeof err.details === 'object' && !Array.isArray(err.details)
        ? (err.details as Record<string, unknown>)
        : undefined;
    throw new ApiError(
      res.status,
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? res.statusText,
      details,
      res.status === 429 || res.status === 409
        ? retryAfterSeconds(details, res.headers?.get('Retry-After'))
        : undefined,
    );
  }
  return data as T;
}

/** Eindeutiger Schlüssel je Aktion (UUID); Fallback für Umgebungen ohne crypto.randomUUID. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * API-Aufruf mit Bearer-Token; bei 401 einmal Token erneuern und wiederholen.
 * Schreibende Aufrufe (POST/PUT/PATCH/DELETE) bekommen einen Idempotency-Key je Aufruf;
 * die automatische Wiederholung nach dem Refresh nutzt denselben Schlüssel (keine Doppelbuchung).
 */
export async function api<T>(method: Method, path: string, opts: RequestOptions = {}): Promise<T> {
  if (method !== 'GET' && !opts.anonymous && !opts.idempotencyKey) {
    opts = { ...opts, idempotencyKey: newIdempotencyKey() };
  }
  if (!opts.anonymous && !useAuth.getState().accessToken && useAuth.getState().refreshToken) {
    await refreshSession();
  }
  try {
    return await raw<T>(method, path, opts);
  } catch (e) {
    if (!opts.anonymous && e instanceof ApiError && e.status === 401 && (await refreshSession())) {
      return raw<T>(method, path, opts);
    }
    if (!opts.anonymous && e instanceof ApiError && e.status === 401) useAuth.getState().clear();
    throw e;
  }
}

export const get = <T>(path: string, signal?: AbortSignal) => api<T>('GET', path, { signal });
export const post = <T>(path: string, body?: unknown) => api<T>('POST', path, { body });
export const del = <T>(path: string, body?: unknown) => api<T>('DELETE', path, { body });

/** Lädt eine Datei (z. B. Datenexport) mit Bearer-Token und gibt Blob + Dateiname zurück. */
export async function download(path: string): Promise<{ blob: Blob; filename: string }> {
  const attempt = async () => {
    const token = useAuth.getState().accessToken;
    const res = await fetch(`${API_BASE}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return res;
  };
  if (!useAuth.getState().accessToken) await refreshSession();
  let res = await attempt();
  if (res.status === 401 && (await refreshSession())) res = await attempt();
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(
      res.status,
      body?.error?.code ?? `HTTP_${res.status}`,
      body?.error?.message ?? res.statusText,
    );
  }
  const cd = res.headers.get('content-disposition') ?? '';
  const filename = /filename="?([^";]+)"?/i.exec(cd)?.[1] ?? 'export.json';
  return { blob: await res.blob(), filename };
}
