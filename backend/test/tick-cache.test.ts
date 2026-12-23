/**
 * Answers per tick and ETag (T-804, ADR-026 point 2, TD-035): lists stay the same within a tick and
 * change with the next one, `updatedAt` is the start of the tick, If-None-Match gives 304, the online list
 * is paged, and an account deletion clears the cached lists at once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { tickStartMs } from '../src/domain/index.js';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createCity, createUser, setMoney, startTick, TEST_PASSWORD } from './fixtures.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await truncateAll(app);
});

const get = (url: string, token: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { ...auth(token), ...headers } });

describe('lists per tick (T-804)', () => {
  it('a ranking stays the same within a tick and changes with the next one', async () => {
    await startTick(app, 10);
    const a = await createUser(app, 'anna');
    await setMoney(app, a.playerId, { cash: 1_000n, bank: 0n });

    const first = await get('/rankings?type=wealth', a.token);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      updatedAt: new Date(tickStartMs(app.world.clock, 10)).toISOString(),
      me: { rank: 1, value: '1000' },
    });
    // A change within the tick is not visible yet: the list is computed once per tick.
    await setMoney(app, a.playerId, { cash: 5_000n });
    const same = await get('/rankings?type=wealth', a.token);
    expect(same.json().me.value).toBe('1000');
    expect(same.headers.etag).toBe(first.headers.etag);

    await startTick(app, 11);
    const next = await get('/rankings?type=wealth', a.token);
    expect(next.json()).toMatchObject({
      updatedAt: new Date(tickStartMs(app.world.clock, 11)).toISOString(),
      me: { rank: 1, value: '5000' },
    });
    expect(next.headers.etag).not.toBe(first.headers.etag);
  });

  it('answers 304 without a body for a matching If-None-Match; the tag differs per player (me)', async () => {
    const a = await createUser(app, 'anna');
    const b = await createUser(app, 'bert');
    const res = await get('/rankings?type=wealth', a.token);
    const tag = res.headers.etag as string;
    expect(tag).toMatch(/^W\/"[\w-]+"$/);
    expect(res.headers['cache-control']).toBe('private, no-cache');

    const cached = await get('/rankings?type=wealth', a.token, { 'if-none-match': tag });
    expect(cached.statusCode).toBe(304);
    expect(cached.body).toBe('');
    // Another player gets another body (own `me`), hence another tag and the full answer.
    const other = await get('/rankings?type=wealth', b.token, { 'if-none-match': tag });
    expect(other.statusCode).toBe(200);
    expect(other.headers.etag).not.toBe(tag);

    // Other lists carry an ETag as well (the calendar needs the city rows that truncateAll removed).
    for (const slug of Object.keys(app.gameParams.city)) await createCity(app, slug);
    for (const url of ['/players/online', '/clans', '/ticker', '/calendar-events']) {
      const r = await get(url, a.token);
      expect(r.statusCode, url).toBe(200);
      expect((await get(url, a.token, { 'if-none-match': r.headers.etag as string })).statusCode, url).toBe(
        304,
      );
    }
  });

  it('pages the online list (at most 100 per page)', async () => {
    const users = [];
    for (const name of ['olga', 'otto', 'oskar']) users.push(await createUser(app, name));
    // Every authenticated request marks its player as seen; then the list is computed once.
    for (const u of users) expect((await get('/players/me', u.token)).statusCode).toBe(200);
    const first = (await get('/players/online?limit=2', users[0]!.token)).json();
    expect(first).toMatchObject({ count: 3, limit: 2, offset: 0 });
    expect(first.players.map((p: { name: string }) => p.name)).toEqual(['olga', 'oskar']);
    const second = (await get('/players/online?limit=2&offset=2', users[0]!.token)).json();
    expect(second.players.map((p: { name: string }) => p.name)).toEqual(['otto']);
    expect((await get('/players/online?limit=101', users[0]!.token)).statusCode).toBe(400);
  });

  it('an account deletion removes the player from the cached lists at once', async () => {
    const a = await createUser(app, 'anna');
    const gone = await createUser(app, 'gustav');
    expect((await get('/rankings?type=wealth', a.token)).json().total).toBe(2);
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/v1/players/me',
      headers: auth(gone.token),
      payload: { password: TEST_PASSWORD },
    });
    expect(del.statusCode).toBe(204);
    const after = (await get('/rankings?type=wealth', a.token)).json();
    expect(after.total).toBe(1);
    expect(after.entries.map((e: { player: { name: string } }) => e.player.name)).toEqual(['anna']);
  });
});
