import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  cityFacts,
  DEFAULT_REAL_WORLD_DATA_DIR,
  REAL_WORLD_NOTICE,
  unmatchedCityKeys,
} from '../src/modules/real-world/real-world.js';
import { createTestApp, truncateAll } from './helpers.js';
import { auth, createUser } from './fixtures.js';

/** T-128 / ADR-025: real-world data is served with its source and never feeds into the game. */
const SRC = fileURLToPath(new URL('../src', import.meta.url));
const read = (file: string) => JSON.parse(readFileSync(join(DEFAULT_REAL_WORLD_DATA_DIR, file), 'utf8'));
const POPULATION = read('city-population.json');
const BIG_MAC = read('big-mac-index.json');

let app: FastifyInstance;
let token: string;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'real-world-'));
  app = await createTestApp();
  await truncateAll(app);
  token = (await createUser(app)).token;
});
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const facts = (slug: string, headers: Record<string, string> = auth(token)) =>
  app.inject({ method: 'GET', url: `/api/v1/cities/${slug}/facts`, headers });

describe('GET /cities/:slug/facts (T-128)', () => {
  it('returns population and Big Mac index with source and license, values unchanged from data/real-world', async () => {
    const res = await facts('berlin');
    expect(res.statusCode).toBe(200);
    const pop = POPULATION.data.berlin;
    const mac = BIG_MAC.data[pop.country];
    const source = (d: typeof POPULATION) => ({
      attribution: d.attribution,
      license: d.license,
      licenseName: d.license_name ?? null,
      licenseUrl: d.license_url,
      url: d.url,
      retrieved: d.retrieved,
    });
    expect(res.json()).toEqual({
      city: 'berlin',
      notice: REAL_WORLD_NOTICE,
      facts: {
        population: {
          value: pop.population,
          year: pop.year,
          label: pop.eurostat_label,
          country: pop.country,
          source: source(POPULATION),
        },
        bigMac: {
          dollarPrice: String(mac.dollar_price),
          eurRawValuation: String(mac.eur_raw_valuation),
          date: mac.date,
          indexEntity: mac.index_entity,
          source: source(BIG_MAC),
        },
      },
    });
  });

  it('serves every city of the parameters that has data', async () => {
    for (const slug of Object.keys(app.gameParams.city).filter((c) => c in POPULATION.data)) {
      const body = (await facts(slug)).json();
      expect(body.facts.population.value, slug).toBe(POPULATION.data[slug].population);
    }
  });

  it('answers 404 for unknown keys, null facts for space locations and 401 without token', async () => {
    expect((await facts('atlantis')).json().error.code).toBe('CITY_NOT_FOUND');
    const space = Object.keys(app.gameParams.space_location)[0];
    if (space) {
      const res = await facts(space);
      expect(res.statusCode).toBe(200);
      expect(res.json().facts).toEqual({ population: null, bigMac: null });
    }
    expect((await facts('berlin', {})).statusCode).toBe(401);
  });

  it('serves only keys of parameters.toml (provisional keys before T-127 stay hidden)', () => {
    const data = app.realWorld;
    const p = app.gameParams;
    const unmatched = Object.keys(POPULATION.data).filter((k) => !(k in p.city));
    expect(unmatchedCityKeys(data, p)).toEqual(unmatched);
    for (const k of unmatched) expect(cityFacts(data, p, k)).toBeNull();
    // An optional short license name is passed through as the link text (licenseName).
    const named = { ...data, bigMac: { ...data.bigMac, license_name: 'Kurzname' } };
    expect(cityFacts(named, p, 'berlin')?.facts.bigMac?.source.licenseName).toBe('Kurzname');
    // A city of the parameters without data gets null facts.
    const empty = { ...data, population: { ...data.population, data: {} } };
    expect(cityFacts(empty, p, 'berlin')?.facts).toEqual({ population: null, bigMac: null });
  });
});

describe('loading data/real-world (fail-closed)', () => {
  async function startWith(file: string, change: (d: Record<string, unknown>) => void) {
    const target = join(dir, file.replace('.json', ''));
    cpSync(DEFAULT_REAL_WORLD_DATA_DIR, target, { recursive: true });
    const d = JSON.parse(readFileSync(join(target, file), 'utf8'));
    change(d);
    writeFileSync(join(target, file), JSON.stringify(d));
    return createTestApp({ REAL_WORLD_DATA_DIR: target });
  }

  it('refuses to start without attribution or with game_mechanics other than false', async () => {
    await expect(startWith('big-mac-index.json', (d) => delete d.attribution)).rejects.toThrow(
      /big-mac-index\.json[\s\S]*attribution/,
    );
    await expect(startWith('city-population.json', (d) => (d.game_mechanics = true))).rejects.toThrow(
      /city-population\.json[\s\S]*game_mechanics/,
    );
    await expect(createTestApp({ REAL_WORLD_DATA_DIR: join(dir, 'missing') })).rejects.toThrow(
      /Invalid real-world data/,
    );
  });
});

describe('isolation from the game (ADR-025)', () => {
  function files(d: string): string[] {
    return readdirSync(d).flatMap((f) => {
      const path = join(d, f);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  }

  it('only app.ts and the real-world module refer to the real-world data', () => {
    const allowed = new Set(['app.ts', 'config/env.ts']);
    for (const f of files(SRC)) {
      const rel = relative(SRC, f).split('\\').join('/');
      if (rel.startsWith('modules/real-world/') || allowed.has(rel)) continue;
      expect(readFileSync(f, 'utf8'), rel).not.toMatch(/real-world|realWorld|REAL_WORLD/);
    }
  });
});
