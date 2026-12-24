import { describe, expect, it } from 'vitest';
import { TickCache } from '../../src/lib/tick-cache.js';

describe('TickCache (T-804)', () => {
  it('computes once per key and tick, shares concurrent computations, recomputes on a new tick', async () => {
    const cache = new TickCache();
    let calls = 0;
    const compute = async () => ++calls;
    const [a, b] = await Promise.all([cache.get('k', 1, compute), cache.get('k', 1, compute)]);
    expect([a, b, calls]).toEqual([1, 1, 1]);
    expect(await cache.get('k', 1, compute)).toBe(1);
    expect(await cache.get('other', 1, compute)).toBe(2);
    expect(await cache.get('k', 2, compute)).toBe(3);
    cache.clear();
    expect(await cache.get('k', 2, compute)).toBe(4);
  });

  it('does not keep a failed computation', async () => {
    const cache = new TickCache();
    await expect(cache.get('k', 1, () => Promise.reject(new Error('db down')))).rejects.toThrow('db down');
    expect(await cache.get('k', 1, async () => 'ok')).toBe('ok');
  });
});
