/**
 * Net-worth ranking (F-GLB-03, T-304, TD-034): every component of the net worth, negative values with an
 * open loan-shark loan, lazy spoilage of goods, the tie-break, paging and `me` for every ranking type.
 * Expected values come from the domain functions (netWorth, assetValue, spoiledQuantity) and parameters.toml.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  assetValue,
  loanSharkRepayTotal,
  netWorth,
  spoiledQuantity,
  tickStartMs,
} from '../src/domain/index.js';
import { currentTick } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import {
  addLot,
  auth,
  createClan,
  createCommodity,
  createEquipmentType,
  createUser,
  createVehicleType,
  setMoney,
  startTick,
} from './fixtures.js';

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

/** Start of the current tick as ISO: the `updatedAt` of lists cached per tick (T-804). */
const tickStartIso = async () =>
  new Date(tickStartMs(app.world.clock, await currentTick(app.prisma))).toISOString();

const rankings = async (token: string, query: string) => {
  const res = await app.inject({ method: 'GET', url: `/api/v1/rankings?${query}`, headers: auth(token) });
  expect(res.statusCode).toBe(200);
  return res.json();
};

describe('net-worth ranking (F-GLB-03, T-304)', () => {
  it('counts money, asset values, spoiled goods at base price, the clan share and the loan debt', async () => {
    const p = app.gameParams;
    const n = 50;
    const good = Object.keys(p.goods).find((g) => p.goods[g]!.spoil_rate > 0)!;
    const [vehicle] = Object.keys(p.vehicles);
    const [weapon] = Object.keys(p.weapons);

    const a = await createUser(app, 'alice');
    const c = await createUser(app, 'carol');
    const b = await createUser(app, 'bob');
    await setMoney(app, a.playerId, { cash: 120_000n, bank: 3_000_000n });
    await setMoney(app, c.playerId, { cash: 0n, bank: 0n });
    // A: one vehicle, one weapon, 40 units of a perishable good bought at tick 0, a clan with C.
    const vt = await createVehicleType(app, vehicle!);
    await app.prisma.vehicle.create({ data: { playerId: a.playerId, vehicleTypeId: vt.id } });
    const et = await createEquipmentType(app, weapon!, 'WEAPON');
    await app.prisma.playerEquipment.create({ data: { playerId: a.playerId, equipmentTypeId: et.id } });
    const commodity = await createCommodity(app, good);
    await addLot(app, a.playerId, commodity.id, 40, 0n, 0);
    await createClan(
      app,
      'NWC',
      [
        { playerId: a.playerId, role: 'GODFATHER' },
        { playerId: c.playerId, role: 'ASSOCIATE' },
      ],
      1_000_001n,
    );
    // B: takes the loan-shark loan (only without assets), then has only a little cash left.
    await setMoney(app, b.playerId, { cash: 0n, bank: 0n });
    const loan = await app.inject({ method: 'POST', url: '/api/v1/loan-shark', headers: auth(b.token) });
    expect(loan.statusCode, loan.body).toBeLessThan(300);
    await setMoney(app, b.playerId, { cash: 5_000n });
    await startTick(app, n);

    const q = spoiledQuantity(p, 40, good, n);
    expect(q).toBeLessThan(40); // spoilage matters for the expected value
    const share = { clanTreasury: 1_000_001n, clanMembers: 2 };
    const nwA = netWorth(p, {
      cash: 120_000n,
      bank: 3_000_000n,
      assetsCt: assetValue(p, { vehicles: [vehicle!], equipment: [{ slot: 'WEAPON', key: weapon! }] }),
      goods: { [good]: q },
      ...share,
    });
    const nwC = netWorth(p, { cash: 0n, bank: 0n, assetsCt: 0n, goods: {}, ...share });
    const nwB = netWorth(p, {
      cash: 5_000n,
      bank: 0n,
      assetsCt: 0n,
      goods: {},
      loanRest: loanSharkRepayTotal(p),
    });
    expect(nwB).toBeLessThan(0n);
    expect(nwA).toBeGreaterThan(nwC);
    expect(nwC).toBeGreaterThan(nwB);

    const body = await rankings(b.token, 'type=wealth');
    expect(body).toMatchObject({ type: 'wealth', total: 3, updatedAt: await tickStartIso() });
    expect(
      body.entries.map((e: { player: { name: string }; value: string }) => [e.player.name, e.value]),
    ).toEqual([
      ['alice', nwA.toString()],
      ['carol', nwC.toString()],
      ['bob', nwB.toString()],
    ]);
    expect(body.entries[0].player.clanTag).toBe('NWC');
    expect(body.me).toEqual({ rank: 3, value: nwB.toString() });
    expect((await rankings(a.token, 'type=wealth')).me).toEqual({ rank: 1, value: nwA.toString() });
  });

  it('breaks ties by name, then id; paging is stable and `me` does not depend on the page', async () => {
    const users = [];
    for (const name of ['delta', 'alpha', 'charlie', 'bravo']) {
      const u = await createUser(app, name);
      await setMoney(app, u.playerId, { cash: 1_000n, bank: 0n });
      users.push(u);
    }
    const names = [];
    for (let offset = 0; offset < 4; offset++) {
      const page = await rankings(users[0]!.token, `type=wealth&limit=1&offset=${offset}`);
      expect(page.entries).toHaveLength(1);
      expect(page.entries[0].rank).toBe(offset + 1);
      expect(page.me).toEqual({ rank: 4, value: '1000' }); // delta is last by name
      names.push(page.entries[0].player.name);
    }
    expect(names).toEqual(['alpha', 'bravo', 'charlie', 'delta']);
  });

  it('`me` for level, reputation and clans; null without a clan', async () => {
    const top = await createUser(app, 'top');
    const low = await createUser(app, 'low');
    await app.prisma.player.update({ where: { id: top.playerId }, data: { level: 9, reputation: 50 } });
    await createClan(app, 'BIG', [{ playerId: top.playerId, role: 'GODFATHER' }], 10_000n);
    await createClan(app, 'SML', [], 1n);

    expect((await rankings(low.token, 'type=level')).me).toEqual({ rank: 2, value: '1' });
    expect((await rankings(top.token, 'type=reputation')).me).toEqual({ rank: 1, value: '50' });
    const clans = await rankings(top.token, 'type=clans');
    expect(clans).toMatchObject({ total: 2, updatedAt: await tickStartIso() });
    expect(clans.me).toEqual({ rank: 1, value: clans.entries[0].value });
    expect((await rankings(low.token, 'type=clans')).me).toBeNull();
  });
});
