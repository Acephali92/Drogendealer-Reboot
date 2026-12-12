import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { currentTick } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import { addLot, auth, createCity, createCommodity, createUser } from './fixtures.js';

let app: FastifyInstance;
let plain: FastifyInstance;

beforeAll(async () => {
  app = await createTestApp({ DEV_TOOLS: 'on' });
  plain = await createTestApp();
});
afterAll(async () => {
  await app.close();
  await plain.close();
});
beforeEach(async () => {
  await truncateAll(app);
});

const post = (a: FastifyInstance, url: string, token: string, payload: unknown) =>
  a.inject({ method: 'POST', url: `/api/v1${url}`, headers: auth(token), payload: payload as object });

describe('POST /dev/ticks (time-lapse, TD-028)', () => {
  it('does not exist without DEV_TOOLS=on', async () => {
    const u = await createUser(plain);
    expect((await post(plain, '/dev/ticks', u.token, { count: 1 })).statusCode).toBe(404);
  });

  it('processes the next ticks with the tick job: a trip with cargo arrives, controls included', async () => {
    const p = app.gameParams;
    const u = await createUser(app);
    await createCity(app, 'berlin');
    await createCity(app, 'hamburg');
    const kokain = await createCommodity(app, 'kokain');
    expect((await post(app, '/players/me/start-city', u.token, { citySlug: 'berlin' })).statusCode).toBe(200);
    await addLot(app, u.playerId, kokain.id, 10, 1_000n);
    const dep = await post(app, '/travel', u.token, { toCitySlug: 'hamburg', mode: 'TRAIN' });
    expect(dep.statusCode).toBe(201);
    const trip = await app.prisma.travel.findFirstOrThrow({ where: { playerId: u.playerId } });
    const start = await currentTick(app.prisma);

    // Enough ticks for arrival and, if there is a control, its timeout (arrival waits for it).
    const count = trip.arriveTick - start + p.travel.control_decision_timeout_ticks;
    const res = await post(app, '/dev/ticks', u.token, { count });
    expect(res.statusCode).toBe(200);
    const expected = Array.from({ length: count }, (_, i) => start + 1 + i);
    expect(res.json()).toEqual({ processed: expected, tick: start + count });
    const ticks = await app.prisma.worldTick.findMany({
      where: { tick: { gt: start } },
      orderBy: { tick: 'asc' },
    });
    expect(ticks.map((t) => t.tick)).toEqual(expected);
    expect(ticks.every((t) => t.finishedAt !== null)).toBe(true);

    const row = await app.prisma.travel.findUniqueOrThrow({ where: { id: trip.id } });
    expect(row.status).toBe('ARRIVED');
    expect(row.controlTick === null || row.controlOutcome !== null).toBe(true); // a control is resolved
    expect(
      await app.prisma.notification.count({ where: { playerId: u.playerId, type: 'TRAVEL_ARRIVED' } }),
    ).toBe(1);

    // The next call goes on from there.
    expect((await post(app, '/dev/ticks', u.token, { count: 2 })).json()).toEqual({
      processed: [start + count + 1, start + count + 2],
      tick: start + count + 2,
    });
  });

  it('accepts only 1 to 100 ticks', async () => {
    const u = await createUser(app);
    for (const body of [{ count: 0 }, { count: 101 }, { count: 1.5 }, {}, { count: 1, extra: true }]) {
      expect((await post(app, '/dev/ticks', u.token, body)).statusCode).toBe(400);
    }
  });
});
