/**
 * ADR-025 (T-128): Reale Daten unter data/real-world/ sind nur Info. Die Simulation darf sie nicht
 * lesen, sonst hätten sie Einfluss auf die Spielmechanik bzw. das Balancing.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('reale Daten (ADR-025)', () => {
  it('sim/src liest data/real-world nicht', () => {
    for (const f of files(join(ROOT, 'sim', 'src'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/real-world/);
  });

  it('jeder Datensatz trägt Quelle, Lizenz, Abrufdatum und game_mechanics = false', () => {
    const dir = join(ROOT, 'data', 'real-world');
    const json = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(json.length).toBeGreaterThan(0);
    for (const f of json) {
      const d = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      for (const k of ['source', 'url', 'license', 'license_name', 'license_url', 'attribution', 'retrieved', 'data']) expect(d[k], `${f}: ${k}`).toBeTruthy();
      expect(d.game_mechanics, f).toBe(false);
    }
  });
});
