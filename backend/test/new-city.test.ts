import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { markets, targetStock } from '../src/domain/index.js';
import { syncCatalog } from '../src/modules/catalog/catalog.js';
import { currentTick, initMarkets, processTick, readMarketStates } from '../src/modules/world/world-clock.js';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createUser } from './fixtures.js';
import { PARAMETERS_TOML } from './domain/golden.js';

/**
 * T-127: a new city reaches a running world through parameters.toml alone. The next start syncs the
 * catalog and creates the missing markets (initMarkets); existing markets stay untouched (ADR-016).
 * The test city copies berlin's values and distances, so no game value is written here (review rule 5).
 */
const NEW = 'teststadt';

/** The section text of `[city.berlin]` up to the next table header. */
function berlinSection(text: string): string {
  const match = /^\[city\.berlin\]\n[\s\S]*?(?=^\[)/m.exec(text);
  if (!match) throw new Error('[city.berlin] not found in parameters.toml');
  return match[0];
}

/** Distance entries "<a>-teststadt" (keys sorted) with berlin's distance to that city, plus berlin itself. */
function distanceLines(text: string): string[] {
  const lines: string[] = [];
  let nearest = Infinity;
  for (const m of text.matchAll(/^"([a-z_]+)-([a-z_]+)" = ([\d_]+)/gm)) {
    const [, a, b, km] = m as unknown as [string, string, string, string];
    if (a !== 'berlin' && b !== 'berlin') continue;
    const other = a === 'berlin' ? b : a;
    const value = Number(km.replaceAll('_', ''));
    nearest = Math.min(nearest, value);
    lines.push(`"${[other, NEW].sort().join('-')}" = ${value}`);
  }
  lines.push(`"${['berlin', NEW].sort().join('-')}" = ${nearest}`);
  return lines;
}

/** parameters.toml with the test city added; without distances when `withDistances` is false. */
function withNewCity(text: string, withDistances = true): string {
  const berlin = berlinSection(text);
  const copy = berlin.replace('[city.berlin]', `[city.${NEW}]`).replace(/^name = .*$/m, 'name = "Teststadt"');
  let out = text.replace(berlin, `${berlin}${copy}`);
  // TOML tables are unordered: the new entries go right below the [distances] header.
  if (withDistances)
    out = out.replace(/^\[distances\]\n/m, `[distances]\n${distanceLines(text).join('\n')}\n`);
  return out;
}

let dir: string;
let running: FastifyInstance;
const extra: FastifyInstance[] = [];

async function start(path: string): Promise<FastifyInstance> {
  const app = await createTestApp({ GAME_PARAMETERS_PATH: path });
  extra.push(app);
  return app;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'new-city-'));
  writeFileSync(join(dir, 'with-city.toml'), withNewCity(PARAMETERS_TOML));
  writeFileSync(join(dir, 'no-distances.toml'), withNewCity(PARAMETERS_TOML, false));
  running = await createTestApp();
  await truncateAll(running);
});
afterAll(async () => {
  // The test city must not stay in the catalog: the next app with the real parameters would refuse it.
  await truncateAll(running);
  for (const app of extra) await app.close();
  await running.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a new city in a running world (T-127)', () => {
  it('starts on the same database, creates the city and its markets and leaves existing markets alone', async () => {
    // A running world: catalog, markets and a few processed ticks, so stocks differ from the target.
    await syncCatalog(running.prisma, running.gameParams);
    await initMarkets(running.prisma, running.gameParams);
    for (let t = 1; t <= 3; t++) {
      expect(await processTick(running.prisma, running.gameParams, running.world, t)).toBe(true);
    }
    const before = await readMarketStates(running.prisma);

    const app = await start(join(dir, 'with-city.toml'));
    const p = app.gameParams;
    expect(p.city[NEW]).toBeDefined();
    expect(app.world.parameterSetHash).not.toBe(running.world.parameterSetHash);
    // Stored as a new parameter version (hash of the exact text, TD-023); later ticks refer to it.
    const set = await app.prisma.parameterSet.findUniqueOrThrow({
      where: { hash: app.world.parameterSetHash },
    });
    expect(set.content).toBe(withNewCity(PARAMETERS_TOML));
    const sets = await app.prisma.parameterSet.count();
    expect(await app.prisma.city.findUnique({ where: { slug: NEW } })).not.toBeNull();

    const after = await readMarketStates(app.prisma);
    expect(after.filter((m) => m.city !== NEW)).toEqual(before); // bit-exact, read raw
    const created = after.filter((m) => m.city === NEW);
    const goods = markets(p)
      .filter(([c]) => c === NEW)
      .map(([, g]) => g)
      .sort();
    expect(goods.length).toBeGreaterThan(0);
    expect(created.map((m) => m.good)).toEqual(goods);
    for (const m of created) {
      expect(m.stock).toBe(targetStock(p, NEW, m.good));
      expect({ noise: m.noise, activeEvent: m.activeEvent, eventTicksLeft: m.eventTicksLeft }).toEqual({
        noise: 0,
        activeEvent: null,
        eventTicksLeft: 0,
      });
    }

    // Journaled once per new market, as INITIAL by SYSTEM in the current tick.
    const tick = await currentTick(app.prisma);
    expect(tick).toBe(3);
    const city = await app.prisma.city.findUniqueOrThrow({ where: { slug: NEW } });
    const initial = await app.prisma.marketStateChange.findMany({ where: { cityId: city.id } });
    expect(initial).toHaveLength(goods.length);
    expect(initial.every((r) => r.cause === 'INITIAL' && r.tick === tick)).toBe(true);

    // The next tick moves the new markets like every other one.
    expect(await processTick(app.prisma, p, app.world, 4)).toBe(true);
    const moved = await app.prisma.marketStateChange.findMany({ where: { cityId: city.id, tick: 4 } });
    expect(moved).toHaveLength(goods.length);
    expect((await app.prisma.worldTick.findUniqueOrThrow({ where: { tick: 4 } })).parameterSetHash).toBe(
      app.world.parameterSetHash,
    );

    // Players can choose it as start city and travel there.
    const a = await createUser(app);
    const b = await createUser(app);
    const startCity = (token: string, citySlug: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/players/me/start-city',
        headers: auth(token),
        payload: { citySlug },
      });
    expect((await startCity(a.token, NEW)).statusCode).toBe(200);
    expect((await startCity(b.token, 'berlin')).statusCode).toBe(200);
    const quote = await app.inject({
      method: 'GET',
      url: `/api/v1/travel/quote?to=${NEW}`,
      headers: auth(b.token),
    });
    expect(quote.statusCode).toBe(200);
    const cities = await app.inject({ method: 'GET', url: '/api/v1/cities', headers: auth(b.token) });
    expect(cities.statusCode).toBe(200);
    expect(cities.body).toContain(NEW);

    // Starting again with the same file creates nothing new.
    const markets_ = await app.prisma.marketState.count();
    const again = await start(join(dir, 'with-city.toml'));
    expect(again.world.parameterSetHash).toBe(app.world.parameterSetHash);
    expect(await again.prisma.marketState.count()).toBe(markets_);
    expect(await again.prisma.city.count({ where: { slug: NEW } })).toBe(1);
    expect(await again.prisma.parameterSet.count()).toBe(sets);
  });

  it('refuses to start when a distance of the new city is missing', async () => {
    await expect(createTestApp({ GAME_PARAMETERS_PATH: join(dir, 'no-distances.toml') })).rejects.toThrow(
      new RegExp(`distances\\.[a-z_]*-?${NEW}[\\s\\S]*distance missing`),
    );
  });
});
