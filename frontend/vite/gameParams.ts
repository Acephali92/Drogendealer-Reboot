/**
 * Vite-Plugin: liest docs/game-design/parameters.toml (Agent 2) beim Build ein (ADR-020, T-115).
 *
 * - `virtual:game-images`  → Kategorie-Platzhalter aus `[images] fallback.<kategorie>`.
 *                             Klein, wird auch im Production-Build genutzt.
 * - `virtual:game-labels`  → Anzeigenamen von Ereignissen (`[events.<schlüssel>] name`), damit das UI
 *                             `activeEvent` nie als Schlüssel zeigt (T-112), und von Waren (`[goods.<slug>] name`).
 *                             Klein, auch im Production-Build.
 * - `virtual:game-params`  → Spielparameter für den Mock-Server (Namen, Bildpfade, Preise …),
 *                             damit Mock und Backend aus derselben Quelle schöpfen.
 *                             Wird nur vom Mock-Code importiert (nicht im Production-Build).
 *
 * Kein Bildpfad und kein Anzeigename steht im Frontend-Code.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { parse } from 'smol-toml';
import type { Plugin } from 'vite';
import { safeImagePath } from '../src/lib/imagePath';

export const PARAMS_PATH = fileURLToPath(new URL('../../docs/game-design/parameters.toml', import.meta.url));
/** Reale Daten (ADR-025, T-128). Nur der Mock-Server liest sie, das Backend liefert sie per API. */
export const REAL_WORLD_DIR = fileURLToPath(new URL('../../data/real-world/', import.meta.url));
const REAL_WORLD_FILES = { population: 'city-population.json', bigMac: 'big-mac-index.json' } as const;

export const IMAGE_CATEGORIES = ['goods', 'vehicles', 'weapons', 'armor', 'crew', 'ships'] as const;

const IMAGES_ID = 'virtual:game-images';
const PARAMS_ID = 'virtual:game-params';
const LABELS_ID = 'virtual:game-labels';
const REAL_WORLD_ID = 'virtual:real-world';
const IDS = [IMAGES_ID, PARAMS_ID, LABELS_ID, REAL_WORLD_ID];

type Table = Record<string, unknown>;

export function readParams(path = PARAMS_PATH): Table {
  return parse(readFileSync(path, 'utf8')) as Table;
}

export function imageFallbacks(params: Table): Record<string, string | null> {
  const fallback = ((params.images as Table | undefined)?.fallback ?? {}) as Table;
  return Object.fromEntries(IMAGE_CATEGORIES.map((c) => [c, safeImagePath(fallback[c])]));
}

export function eventNames(params: Table): Record<string, string> {
  const events = (params.events ?? {}) as Record<string, Table>;
  return Object.fromEntries(
    Object.entries(events)
      .filter(([, e]) => typeof e?.name === 'string')
      .map(([k, e]) => [k, e.name as string]),
  );
}

/** Anzeigenamen der Waren nach Slug (`[goods.<slug>] name`), Stammdaten statt Marktabfrage (T-807a). */
export function commodityNames(params: Table): Record<string, string> {
  const goods = (params.goods ?? {}) as Record<string, Table>;
  return Object.fromEntries(
    Object.entries(goods)
      .filter(([, g]) => typeof g?.name === 'string')
      .map(([k, g]) => [k, g.name as string]),
  );
}

export function gameParamsPlugin(path = PARAMS_PATH): Plugin {
  return {
    name: 'game-params',
    resolveId(id) {
      if (IDS.includes(id)) return '\0' + id;
      return null;
    },
    load(id) {
      if (!IDS.some((x) => id === '\0' + x)) return null;
      if (id === '\0' + REAL_WORLD_ID) {
        const out: Record<string, unknown> = {};
        for (const [key, file] of Object.entries(REAL_WORLD_FILES)) {
          const p = REAL_WORLD_DIR + file;
          this.addWatchFile(p);
          out[key] = JSON.parse(readFileSync(p, 'utf8'));
        }
        return `export default ${JSON.stringify(out)};`;
      }
      this.addWatchFile(path);
      const params = readParams(path);
      if (id === '\0' + IMAGES_ID) {
        return `export const imageFallbacks = ${JSON.stringify(imageFallbacks(params))};`;
      }
      if (id === '\0' + LABELS_ID) {
        return (
          `export const eventNames = ${JSON.stringify(eventNames(params))};\n` +
          `export const commodityNames = ${JSON.stringify(commodityNames(params))};`
        );
      }
      return `export default ${JSON.stringify(params)};`;
    },
  };
}
