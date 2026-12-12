/**
 * Real-world data as information only (ADR-025, T-128). Reads the versioned JSON files in
 * data/real-world/ (Agent 5) once at startup; no external API at runtime.
 *
 * These values never feed into the game: neither src/domain/ nor any game service imports this module
 * (test/real-world.test.ts checks that). The only consumer is GET /cities/:slug/facts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { GameParameters } from '../../domain/index.js';

/** Repo default: <repo>/data/real-world (same depth from src/modules/real-world and dist/modules/real-world). */
export const DEFAULT_REAL_WORLD_DATA_DIR = fileURLToPath(
  new URL('../../../../data/real-world', import.meta.url),
);

/** Shown next to every value (data/real-world/README.md, "Anzeige im Spiel"). */
export const REAL_WORLD_NOTICE = 'Reale Daten, kein Einfluss aufs Spiel';

/** Every dataset carries its source, license and retrieval date and declares itself free of game effect. */
const envelope = <T extends z.ZodType>(entry: T) =>
  z.object({
    source: z.string().min(1),
    url: z.url(),
    license: z.string().min(1),
    /** Short license name for a link text, e.g. "CC BY 4.0" (optional until Agent 5 adds it). */
    license_name: z.string().min(1).optional(),
    license_url: z.url(),
    attribution: z.string().min(1),
    retrieved: z.iso.date(),
    game_mechanics: z.literal(false),
    data: z.record(z.string(), entry),
  });

const populationFile = envelope(
  z.object({
    name: z.string().min(1),
    country: z.string().regex(/^[A-Z]{2}$/),
    provisional_key: z.boolean(),
    population: z.number().int().positive(),
    year: z.number().int(),
    eurostat_label: z.string().min(1),
  }),
);

const bigMacFile = envelope(
  z.object({
    index_entity: z.string().min(1),
    date: z.iso.date(),
    dollar_price: z.number().positive(),
    eur_raw_valuation: z.number(),
  }),
);

type PopulationFile = z.infer<typeof populationFile>;
type BigMacFile = z.infer<typeof bigMacFile>;

export interface RealWorldData {
  readonly population: PopulationFile;
  readonly bigMac: BigMacFile;
}

export class InvalidRealWorldDataError extends Error {
  constructor(file: string, details: readonly string[]) {
    super(`Invalid real-world data in ${file}:\n${details.map((d) => `  ${d}`).join('\n')}`);
    this.name = 'InvalidRealWorldDataError';
  }
}

function readDataset<T extends z.ZodType>(dir: string, file: string, schema: T): z.infer<T> {
  const path = join(dir, file);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new InvalidRealWorldDataError(path, [err instanceof Error ? err.message : String(err)]);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidRealWorldDataError(
      path,
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return parsed.data;
}

/** Reads and validates both datasets. Throws on any problem (fail-closed like parameters.toml). */
export function loadRealWorldData(dir: string = DEFAULT_REAL_WORLD_DATA_DIR): RealWorldData {
  return Object.freeze({
    population: readDataset(dir, 'city-population.json', populationFile),
    bigMac: readDataset(dir, 'big-mac-index.json', bigMacFile),
  });
}

/** Population entries whose key is no city of the parameters (e.g. provisional keys before T-127). */
export function unmatchedCityKeys(data: RealWorldData, params: GameParameters): string[] {
  return Object.keys(data.population.data).filter((k) => !(k in params.city));
}

const sourceView = (d: PopulationFile | BigMacFile) => ({
  attribution: d.attribution,
  license: d.license,
  licenseName: d.license_name ?? null,
  licenseUrl: d.license_url,
  url: d.url,
  retrieved: d.retrieved,
});

/**
 * Facts for a location of the parameters, or null if the key is unknown (404). Only keys of
 * parameters.toml are served; space locations and cities without data get null facts. Decimal values go
 * out as strings, unrounded, like all non-integer values of the API.
 */
export function cityFacts(data: RealWorldData, params: GameParameters, slug: string) {
  if (!Object.hasOwn(params.city, slug) && !Object.hasOwn(params.space_location, slug)) return null;
  const pop = Object.hasOwn(params.city, slug) ? data.population.data[slug] : undefined;
  const mac = pop ? data.bigMac.data[pop.country] : undefined;
  return {
    city: slug,
    notice: REAL_WORLD_NOTICE,
    facts: {
      population: pop
        ? {
            value: pop.population,
            year: pop.year,
            label: pop.eurostat_label,
            country: pop.country,
            source: sourceView(data.population),
          }
        : null,
      bigMac: mac
        ? {
            dollarPrice: String(mac.dollar_price),
            eurRawValuation: String(mac.eur_raw_valuation),
            date: mac.date,
            indexEntity: mac.index_entity,
            source: sourceView(data.bigMac),
          }
        : null,
    },
  };
}
