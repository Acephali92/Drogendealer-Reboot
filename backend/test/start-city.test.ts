import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp, truncateAll } from './helpers.js';
import { addTravel, auth, createCity, createUser } from './fixtures.js';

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

const choose = (token: string, payload: unknown, key?: string) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/players/me/start-city',
    headers: { ...auth(token), ...(key ? { 'idempotency-key': key } : {}) },
    payload: payload as Record<string, unknown>,
  });

describe('POST /players/me/start-city (T-125)', () => {
  it('places a new player once in an earth city of their choice (idempotent)', async () => {
    const u = await createUser(app);
    const berlin = await createCity(app, 'berlin');
    await createCity(app, 'hamburg');
    const me = await app.inject({ method: 'GET', url: '/api/v1/players/me', headers: auth(u.token) });
    expect(me.json().player.currentCity).toBeNull();

    const res = await choose(u.token, { citySlug: 'berlin' }, 'start');
    expect(res.statusCode).toBe(200);
    expect(res.json().player).toMatchObject({
      id: u.playerId,
      status: 'IDLE',
      currentCity: { id: berlin.id, slug: 'berlin', name: app.gameParams.city.berlin!.name },
    });
    expect((await choose(u.token, { citySlug: 'berlin' }, 'start')).json()).toEqual(res.json());

    const again = await choose(u.token, { citySlug: 'hamburg' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('START_CITY_ALREADY_SET');
    // Trading and travelling work from here on.
    const quote = await app.inject({
      method: 'GET',
      url: '/api/v1/travel/quote?to=hamburg',
      headers: auth(u.token),
    });
    expect(quote.statusCode).toBe(200);
  });

  it('refuses unknown places, space locations, bad bodies and players who were placed before', async () => {
    const u = await createUser(app);
    const from = await createCity(app, 'berlin');
    const to = await createCity(app, 'hamburg');
    await createCity(app, 'mond');
    const code = async (payload: unknown, token = u.token) => {
      const r = await choose(token, payload);
      return [r.statusCode, r.json().error?.code];
    };
    expect(await code({ citySlug: 'atlantis' })).toEqual([404, 'CITY_NOT_FOUND']);
    expect(await code({ citySlug: 'mond' })).toEqual([400, 'INVALID_START_CITY']);
    expect((await code({ cityId: from.id }))[0]).toBe(400);
    expect((await code({ citySlug: 'Berlin!' }))[0]).toBe(400);

    // On the road there is no current city either, but the start city has long been chosen.
    const v = await createUser(app);
    await app.prisma.player.update({
      where: { id: v.playerId },
      data: { currentCityId: null, status: 'TRAVELING' },
    });
    await addTravel(app, { playerId: v.playerId, fromCityId: from.id, toCityId: to.id });
    expect(await code({ citySlug: 'berlin' }, v.token)).toEqual([409, 'START_CITY_ALREADY_SET']);
    expect(
      (await app.prisma.player.findUniqueOrThrow({ where: { id: v.playerId } })).currentCityId,
    ).toBeNull();
  });
});
