/**
 * Answers per tick (T-804, ADR-026 point 2, TD-035): game state changes every tick (10 minutes) or through
 * trades, so lists such as rankings or the online list are computed at most once per tick. Constant
 * reloading therefore gains nothing and costs the database nothing.
 *
 * Only the newest tick is kept per key, so the cache holds one value per list and stays small. A failed
 * computation is not kept. `clear()` drops everything (account deletion, so that a pseudonymised name does
 * not stay visible until the next tick; tests).
 */
export class TickCache {
  private readonly entries = new Map<string, { tick: number; value: Promise<unknown> }>();

  /** The value of `key` for `tick`, computed once per tick (concurrent requests share the computation). */
  get<T>(key: string, tick: number, compute: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && hit.tick === tick) return hit.value as Promise<T>;
    const value = compute();
    this.entries.set(key, { tick, value });
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    });
    return value;
  }

  clear(): void {
    this.entries.clear();
  }
}
