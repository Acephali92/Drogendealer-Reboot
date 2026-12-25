/**
 * Rate limiting store (T-804, ADR-026 point 3, TD-035): sliding window per key.
 *
 * The interface hides where the counters live. Today they are in memory (one server process); with
 * several processes a Redis store implements the same interface without other changes.
 */
export interface RateLimitResult {
  readonly allowed: boolean;
  /** Milliseconds until the next request would be allowed (0 if allowed). */
  readonly retryAfterMs: number;
}

export interface RateLimitStore {
  /** Counts a request under `key` at `nowMs` if fewer than `limit` fall into the last `windowMs`. */
  hit(key: string, limit: number, windowMs: number, nowMs: number): RateLimitResult;
  /** Drops every key whose window has run out (keys hold client IPs: kept only as long as needed). */
  sweep(nowMs: number): void;
}

/**
 * Sliding window as a log of request times per key (at most `limit` entries each). Only allowed requests
 * are recorded, so a client that keeps hammering does not extend its own ban.
 *
 * Bounded memory (Agent 1, condition 1): at most `maxKeys` keys. A Map keeps insertion order; every hit
 * moves its key to the end, and above the bound the least recently used key is dropped. Changing IPs can
 * therefore not fill the memory; an evicted key only starts with a fresh window.
 *
 * Data minimisation: a key (account id, IPv4 address or IPv6 /64 prefix) is only needed while one of its
 * requests is inside the window. `sweep` drops keys whose newest request has left it; the plugin runs it
 * every minute, so no address stays in memory for more than window + one minute.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly keys = new Map<string, { log: number[]; expiresAt: number }>();

  constructor(private readonly maxKeys: number) {
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) throw new RangeError(`invalid maxKeys ${maxKeys}`);
  }

  /** Number of keys held (for tests and monitoring). */
  get size(): number {
    return this.keys.size;
  }

  hit(key: string, limit: number, windowMs: number, nowMs: number): RateLimitResult {
    const since = nowMs - windowMs;
    const log = (this.keys.get(key)?.log ?? []).filter((t) => t > since);
    this.keys.delete(key);
    let result: RateLimitResult;
    if (log.length >= limit) {
      result = { allowed: false, retryAfterMs: Math.max(1, log[0]! + windowMs - nowMs) };
    } else {
      log.push(nowMs);
      result = { allowed: true, retryAfterMs: 0 };
    }
    // The newest recorded request leaves the window at expiresAt; until then the key is needed.
    this.keys.set(key, { log, expiresAt: log[log.length - 1]! + windowMs });
    while (this.keys.size > this.maxKeys) this.keys.delete(this.keys.keys().next().value!);
    return result;
  }

  sweep(nowMs: number): void {
    for (const [key, entry] of this.keys) if (entry.expiresAt <= nowMs) this.keys.delete(key);
  }
}
