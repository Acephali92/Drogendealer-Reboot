import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parse } from 'smol-toml';
import { $Enums } from '@prisma/client';
import {
  CLAN_RANKS,
  IMAGE_CATEGORIES,
  validateGameParameters,
  type GameParameters,
} from '../../src/domain/index.js';
import {
  DEFAULT_GAME_PARAMETERS_PATH,
  loadGameParameters,
  parseGameParameters,
} from '../../src/config/parameters.js';
import { golden, PARAMETERS_TOML } from './golden.js';

/** Raw TOML data as the loader sees it (integers as BigInt), freshly parsed for mutation. */
type Raw = Record<string, Record<string, unknown>>;
const raw = (): Raw => parse(PARAMETERS_TOML, { integersAsBigInt: true }) as unknown as Raw;
const section = (r: Raw, ...path: string[]) =>
  path.reduce<Record<string, unknown>>((obj, key) => obj[key] as Record<string, unknown>, r);

function issuesFor(mutate: (r: Raw) => void) {
  const r = raw();
  mutate(r);
  const result = validateGameParameters(r);
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.issues;
}

describe('the real parameters.toml', () => {
  it('passes schema and cross-reference validation', () => {
    const result = validateGameParameters(raw());
    if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
    expect(result.params.meta.tick_minutes * result.params.meta.ticks_per_day).toBe(1440);
  });

  it('is the file the golden vectors were generated from', () => {
    const hash = createHash('sha256').update(PARAMETERS_TOML, 'utf8').digest('hex');
    expect(hash, 'regenerate: python3 -I backend/scripts/export-golden-vectors.py').toBe(
      golden.sources['parameters.toml'],
    );
  });

  it('is parsed exactly like Python tomllib (parser conformance)', () => {
    expect(parse(PARAMETERS_TOML)).toEqual(golden.parameters);
  });

  it('maps money to bigint cents and other numbers to number', () => {
    const p: GameParameters = parseGameParameters(PARAMETERS_TOML);
    expect(p.player.start_cash_black).toBe(200_000n);
    expect(p.goods.gras?.base_price).toBe(1_000n);
    expect(p.city.berlin?.fuel_price).toBe(185n);
    expect(typeof p.meta.tick_minutes).toBe('number');
    expect(p.economy.min_stock).toBe(1);
    // Display name: a non-empty string, its value is game content (ADR-025); the key stays technical.
    expect(p.city.berlin?.name).toEqual(expect.stringMatching(/\S/));
  });

  it('is deeply frozen after loading', () => {
    const p = loadGameParameters();
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.goods.gras)).toBe(true);
    expect(DEFAULT_GAME_PARAMETERS_PATH.endsWith('docs/game-design/parameters.toml')).toBe(true);
  });
});

describe('invalid parameters are rejected with a precise path', () => {
  it.each([
    [
      'money written as float',
      (r: Raw) => (section(r, 'goods', 'gras').base_price = 1000.5),
      'goods.gras.base_price',
    ],
    ['negative money', (r: Raw) => (section(r, 'player').start_cash_black = -1n), 'player.start_cash_black'],
    ['integer written as float', (r: Raw) => (section(r, 'meta').tick_minutes = 10.5), 'meta.tick_minutes'],
    [
      'probability above 1',
      (r: Raw) => (section(r, 'events', 'razzia').probability = 1.5),
      'events.razzia.probability',
    ],
    ['unknown key (typo)', (r: Raw) => (section(r, 'goods', 'gras').bse_price = 1n), 'goods.gras'],
    ['missing key', (r: Raw) => delete section(r, 'combat').alpha, 'combat.alpha'],
    ['unknown realm', (r: Raw) => (section(r, 'goods', 'gras').realm = 'hell'), 'goods.gras.realm'],
    ['value outside [bounds]', (r: Raw) => (section(r, 'economy').elasticity = 0.1), 'economy.elasticity'],
    [
      'unknown good in city supply',
      (r: Raw) => (section(r, 'city', 'berlin', 'supply').zucker = 1.2),
      'city.berlin.supply.zucker',
    ],
    [
      'missing distance',
      (r: Raw) => delete section(r, 'distances')['amsterdam-berlin'],
      'distances.amsterdam-berlin',
    ],
    [
      'unsorted distance key',
      (r: Raw) => {
        const d = section(r, 'distances');
        d['berlin-amsterdam'] = d['amsterdam-berlin'];
        delete d['amsterdam-berlin'];
      },
      'distances.berlin-amsterdam',
    ],
    ['tick length not dividing the day', (r: Raw) => (section(r, 'meta').tick_minutes = 7n), 'meta'],
    [
      'unknown clan rank',
      (r: Raw) => (section(r, 'clans').election_voter_min_rank = 'BOSS'),
      'clans.election_voter_min_rank',
    ],
    [
      'unknown profession in unlock',
      (r: Raw) => (section(r, 'unlocks', 'lkw').field = 'zauberei'),
      'unlocks.lkw.field',
    ],
    ['k_start outside [k_min, k_max]', (r: Raw) => (section(r, 'npc').k_max = 0.5), 'npc.k_start'],
    [
      'image with ".."',
      (r: Raw) => (section(r, 'goods', 'gras').image = 'goods/../../etc/x.webp'),
      'goods.gras.image',
    ],
    [
      'absolute image path',
      (r: Raw) => (section(r, 'goods', 'gras').image = '/goods/gras.webp'),
      'goods.gras.image',
    ],
    [
      'image with wrong extension',
      (r: Raw) => (section(r, 'goods', 'gras').image = 'goods/gras.gif'),
      'goods.gras.image',
    ],
    [
      'image in a foreign category',
      (r: Raw) => (section(r, 'goods', 'gras').image = 'vehicles/gras.webp'),
      'goods.gras.image',
    ],
    [
      'image on a weapon outside weapons/',
      (r: Raw) => (section(r, 'weapons', 'messer').image = 'armor/messer.png'),
      'weapons.messer.image',
    ],
    [
      'unknown fallback category',
      (r: Raw) => (section(r, 'images', 'fallback').food = 'goods/_fallback.svg'),
      'images.fallback',
    ],
    [
      'fallback in a foreign category',
      (r: Raw) => (section(r, 'images', 'fallback').goods = 'armor/_fallback.svg'),
      'images.fallback.goods',
    ],
    [
      'unsupported extension in allowed_extensions',
      (r: Raw) => (section(r, 'images').allowed_extensions = ['.gif']),
      'images.allowed_extensions.0',
    ],
    [
      'image extension not in allowed_extensions',
      (r: Raw) => (section(r, 'images').allowed_extensions = ['.png']),
      'goods.gras.image',
    ],
    [
      'base_dir escaping the repo',
      (r: Raw) => (section(r, 'images').base_dir = '../outside'),
      'images.base_dir',
    ],
    [
      'gambling rate above 1 (T-121)',
      (r: Raw) => (section(r, 'laundering', 'tiers', 'gambling').rate_max = 1.2),
      'laundering.tiers.gambling.rate_max',
    ],
    [
      'gambling rate_min above rate_max',
      (r: Raw) =>
        Object.assign(section(r, 'laundering', 'tiers', 'gambling'), { rate_min: 0.95, rate_max: 0.9 }),
      'laundering.tiers.gambling',
    ],
    [
      'fixed rate of 0',
      (r: Raw) => (section(r, 'laundering', 'tiers', 'strawman').rate = 0),
      'laundering.tiers.strawman.rate',
    ],
    [
      'minimum amount above the daily cap',
      (r: Raw) => (section(r, 'laundering', 'tiers', 'shell').min_amount = 200_000_000n),
      'laundering.tiers.shell.min_amount',
    ],
    [
      'duplicate tier number',
      (r: Raw) => (section(r, 'laundering', 'tiers', 'shell').tier = 1n),
      'laundering.tiers',
    ],
    [
      'duplicate rank',
      (r: Raw) => (section(r, 'clans').ranks = ['GODFATHER', 'GODFATHER', 'CAPO', 'SOLDIER', 'ASSOCIATE']),
      'clans.ranks',
    ],
  ])('%s', (_name, mutate, path) => {
    const issues = issuesFor(mutate);
    expect(issues.map((i) => i.path)).toContain(path);
  });

  it('rejects unknown rank values', () => {
    const issues = issuesFor((r) => (section(r, 'clans').ranks = ['GODFATHER', 'BOSS']));
    expect(issues.map((i) => i.path)).toContain('clans.ranks.1');
  });

  it('reports all problems at once', () => {
    const issues = issuesFor((r) => {
      section(r, 'goods', 'gras').base_price = 1.5;
      section(r, 'meta').currency = 'USD';
    });
    expect(issues.map((i) => i.path)).toEqual(
      expect.arrayContaining(['goods.gras.base_price', 'meta.currency']),
    );
  });

  it('fails fast on TOML syntax errors and missing files', () => {
    expect(() => parseGameParameters('[meta\nversion = 1')).toThrow(/toml syntax/);
    expect(() => loadGameParameters('/does/not/exist.toml')).toThrow(/\(file\)/);
    expect(() =>
      parseGameParameters(PARAMETERS_TOML.replace('base_price = 1_000', 'base_price = 10.5')),
    ).toThrow(/goods\.gras\.base_price/);
  });
});

describe('[bounds] with nested paths (T-120 prep)', () => {
  const withBound = (path: string, range: [number, number]) => (r: Raw) => {
    section(r, 'bounds')[path] = range;
  };

  it('accepts a bound on a nested numeric parameter that is in range', () => {
    const volume = Number(section(raw(), 'goods', 'gras').volume);
    const r = raw();
    withBound('goods.gras.volume', [volume - 1, volume + 1])(r);
    const result = validateGameParameters(r);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
  });

  it('reports a nested value outside its bounds with the full path', () => {
    const volume = Number(section(raw(), 'goods', 'gras').volume);
    const issues = issuesFor(withBound('goods.gras.volume', [volume + 1, volume + 5]));
    expect(issues.map((i) => i.path)).toContain('goods.gras.volume');
  });

  it.each(['goods.gras.name', 'goods.nope.volume', 'goods.__proto__.x', 'goods.gras.volume.deeper'])(
    'rejects %s as unknown or non-numeric',
    (path) => {
      const issues = issuesFor(withBound(path, [0, 1]));
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: `bounds.${path}`,
          message: expect.stringMatching(/unknown or non-numeric/),
        }),
      );
    },
  );

  it('rejects malformed bound keys', () => {
    expect(issuesFor(withBound('economy', [0, 1])).map((i) => i.path)).toContain('bounds.economy');
    expect(issuesFor(withBound('Economy.Elasticity', [0, 1])).map((i) => i.path)).toContain(
      'bounds.Economy.Elasticity',
    );
  });
});

describe('images (ADR-020, T-113/T-114a)', () => {
  /** Removes every image field and [images] – the state before T-113. */
  const stripImages = (r: Raw) => {
    for (const category of IMAGE_CATEGORIES) {
      for (const entry of Object.values(section(r, category)))
        delete (entry as Record<string, unknown>).image;
    }
    delete r.images;
  };

  it('loads the real parameters.toml with the image mapping from T-113', () => {
    const result = validateGameParameters(raw());
    if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
    const { params } = result;
    expect(params.images?.base_dir).toBe('frontend/public/images');
    expect(params.images?.allowed_extensions).toEqual(['.webp', '.png', '.svg']);
    for (const category of IMAGE_CATEGORIES) {
      expect(params.images?.fallback[category]).toBe(`${category}/_fallback.svg`);
    }
    // Convention: file name = key (ADR-020).
    expect(params.goods.gras?.image).toBe('goods/gras.webp');
    expect(params.ships.kreuzer?.image).toBe('ships/kreuzer.webp');
  });

  it('still loads without any image fields (backwards compatible)', () => {
    const r = raw();
    stripImages(r);
    const result = validateGameParameters(r);
    if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
    expect(result.params.images).toBeUndefined();
    expect(result.params.goods.gras?.image).toBeUndefined();
  });

  it('accepts .png and .svg images when allowed', () => {
    const r = raw();
    section(r, 'vehicles', 'kleinwagen').image = 'vehicles/kleinwagen.png';
    section(r, 'weapons', 'messer').image = 'weapons/messer.svg';
    expect(validateGameParameters(r).ok).toBe(true);
  });
});

describe('clan ranks (ADR-021)', () => {
  it('uses exactly the values of the database enum ClanRole', () => {
    expect([...CLAN_RANKS].sort()).toEqual(Object.values($Enums.ClanRole).sort());
  });

  it('rejects the former German rank values since T-117 (ADR-021)', () => {
    const issues = issuesFor((r) => {
      const clans = section(r, 'clans');
      clans.ranks = ['PATE', 'CONSIGLIERE', 'CAPO', 'SOLDAT', 'MITLAEUFER'];
      clans.election_voter_min_rank = 'SOLDAT';
    });
    expect(issues.map((i) => i.path)).toEqual(
      expect.arrayContaining([
        'clans.ranks.0',
        'clans.ranks.3',
        'clans.ranks.4',
        'clans.election_voter_min_rank',
      ]),
    );
  });

  it('loads the real parameters.toml with the technical rank values and no warnings', () => {
    const result = validateGameParameters(raw());
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.params.clans.ranks).toEqual([...CLAN_RANKS]);
    expect(result.warnings).toEqual([]);
  });

  it('accepts the technical values without warnings (state after T-117)', () => {
    const r = raw();
    const clans = section(r, 'clans');
    clans.ranks = [...CLAN_RANKS];
    clans.election_voter_min_rank = 'SOLDIER';
    clans.election_candidate_min_rank = 'CAPO';
    clans.no_confidence_min_rank = 'CAPO';
    const result = validateGameParameters(r);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.warnings).toEqual([]);
    expect(result.params.clans.ranks).toEqual([...CLAN_RANKS]);
  });
});

describe('display names on weapons, armor and crew (T-117)', () => {
  it('accepts an optional name and keeps it', () => {
    const r = raw();
    section(r, 'weapons', 'messer').name = 'Klappmesser';
    section(r, 'armor', 'weste').name = 'Schutzweste';
    section(r, 'crew', 'profi').name = 'Profi';
    const result = validateGameParameters(r);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.params.weapons.messer?.name).toBe('Klappmesser');
    expect(result.params.crew.profi?.name).toBe('Profi');
  });

  it('rejects an empty name and still rejects unknown keys', () => {
    expect(issuesFor((r) => (section(r, 'armor', 'weste').name = '')).map((i) => i.path)).toContain(
      'armor.weste.name',
    );
    expect(issuesFor((r) => (section(r, 'crew', 'profi').nme = 'x')).map((i) => i.path)).toContain(
      'crew.profi',
    );
  });
});

describe('calendar events (T-129, F-CTY-04)', () => {
  it('loads the real calendar with fixed and Easter-anchored events', () => {
    const p = parseGameParameters(PARAMETERS_TOML);
    const events = Object.values(p.calendar_events ?? {});
    expect(events.length).toBeGreaterThan(0);
    expect(events.some((e) => e.anchor === 'fixed')).toBe(true);
    expect(events.some((e) => e.anchor === 'easter')).toBe(true);
    for (const e of events) expect(p.city[e.city]).toBeDefined();
  });

  it('still loads without any calendar events (optional section)', () => {
    const r = raw();
    delete r.calendar_events;
    expect(validateGameParameters(r).ok).toBe(true);
  });

  const firstFixed = (r: Raw) =>
    Object.keys(section(r, 'calendar_events')).find(
      (k) => section(r, 'calendar_events', k).anchor === 'fixed',
    )!;
  const firstEaster = (r: Raw) =>
    Object.keys(section(r, 'calendar_events')).find(
      (k) => section(r, 'calendar_events', k).anchor === 'easter',
    )!;

  it('rejects invalid calendar days, including 02-29', () => {
    for (const bad of ['13-01', '02-29', '04-31', '1-05', 'xx-yy']) {
      const paths = issuesFor((r) => (section(r, 'calendar_events', firstFixed(r)).from = bad)).map(
        (i) => i.path,
      );
      expect(paths.some((path) => path.startsWith('calendar_events.') && path.endsWith('.from'))).toBe(true);
    }
  });

  it('rejects Easter offsets out of range or in the wrong order', () => {
    expect(
      issuesFor((r) => (section(r, 'calendar_events', firstEaster(r)).from = 100n)).some((i) =>
        i.path.endsWith('.from'),
      ),
    ).toBe(true);
    expect(
      issuesFor((r) => {
        const e = section(r, 'calendar_events', firstEaster(r));
        e.from = 5n;
        e.to = 1n;
      }).some((i) => i.path.endsWith('.to')),
    ).toBe(true);
  });

  it('rejects a police factor below 1 and unknown fields', () => {
    expect(
      issuesFor((r) => (section(r, 'calendar_events', firstFixed(r)).police = 0.9)).length,
    ).toBeGreaterThan(0);
    expect(
      issuesFor((r) => (section(r, 'calendar_events', firstFixed(r)).polize = 1.2)).length,
    ).toBeGreaterThan(0);
  });

  it('cross-checks city and goods (earth goods only)', () => {
    const cityIssues = issuesFor((r) => (section(r, 'calendar_events', firstFixed(r)).city = 'atlantis'));
    expect(cityIssues.some((i) => i.message.includes('unknown city'))).toBe(true);
    const goodIssues = issuesFor(
      (r) => (section(r, 'calendar_events', firstFixed(r)).demand = { einhorn: 1.2 }),
    );
    expect(goodIssues.some((i) => i.message.includes('unknown good'))).toBe(true);
    const spaceGood = Object.entries(parseGameParameters(PARAMETERS_TOML).goods).find(
      ([, g]) => g.realm === 'space',
    )![0];
    const spaceIssues = issuesFor(
      (r) => (section(r, 'calendar_events', firstFixed(r)).demand = { [spaceGood]: 1.2 }),
    );
    expect(spaceIssues.some((i) => i.message.includes('only earth goods'))).toBe(true);
  });
});

describe('market knowledge (T-801, ADR-027, F-FAIR-01/02/04)', () => {
  it('loads reputation, trend and knowledge with a city sentence for every city', () => {
    const p = parseGameParameters(PARAMETERS_TOML);
    expect(p.reputation?.phrases.spottbillig).toContain('{waren}');
    expect(p.trend?.labels5).toHaveLength(5);
    expect(p.knowledge?.levels[0]).toBe(0);
    expect(p.knowledge?.min_daily_turnover).toBeTypeOf('bigint');
    for (const c of Object.values(p.city)) expect(c.reputation?.length).toBeGreaterThan(0);
  });

  it('still loads without the sections (optional)', () => {
    const r = raw();
    delete r.reputation;
    delete r.trend;
    delete r.knowledge;
    for (const c of Object.values(section(r, 'city'))) delete (c as Record<string, unknown>).reputation;
    for (const b of Object.keys(section(r, 'bounds')))
      if (/^(reputation|knowledge)\./.test(b)) delete section(r, 'bounds')[b];
    expect(validateGameParameters(r).ok).toBe(true);
  });

  it('rejects thresholds in the wrong order and phrases without {waren}', () => {
    expect(issuesFor((r) => (section(r, 'reputation').billig_max_q = 1.1)).length).toBeGreaterThan(0);
    expect(
      issuesFor((r) => (section(r, 'reputation', 'phrases').billig = 'alles günstig')).some((i) =>
        i.path.startsWith('reputation.phrases.billig'),
      ),
    ).toBe(true);
  });

  it('rejects trend steps that do not increase or have the wrong count', () => {
    expect(issuesFor((r) => (section(r, 'trend').steps3 = [1.08, 0.92])).length).toBeGreaterThan(0);
    expect(issuesFor((r) => (section(r, 'trend').labels3 = ['a', 'b'])).length).toBeGreaterThan(0);
  });

  it('rejects inconsistent knowledge levels', () => {
    expect(issuesFor((r) => (section(r, 'knowledge').levels = [1n, 3n, 10n, 20n])).length).toBeGreaterThan(0);
    expect(issuesFor((r) => (section(r, 'knowledge').trend_steps = [3n, 4n, 5n, 5n])).length).toBeGreaterThan(
      0,
    );
    expect(issuesFor((r) => (section(r, 'knowledge').level_names = ['Fremd'])).length).toBeGreaterThan(0);
    expect(issuesFor((r) => (section(r, 'knowledge').max_days = 15n)).length).toBeGreaterThan(0);
  });
});
