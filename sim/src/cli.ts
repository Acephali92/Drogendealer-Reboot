/**
 * Kommandozeile der Balancing-Simulation.
 *
 *   npm run sim -- list
 *   npm run sim -- run base ext --params ../docs/game-design/parameters.toml [--seeds 4] [--days 30] [--set economy.elasticity=0.4] [--opt botRestart=true] [--seed-prefix k15]
 *   npm run sim -- registry            # Tabelle für docs/balancing/BALANCING_PARAMETERS.md
 *   npm run sim -- check [--seeds 24]  # nächtlicher balance-check (ADR-012, T-503), Exit 1 bei Zielverletzung
 *
 * Ergebnisse: sim/out/<szenario>/summary.json und summary.md
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { loadParams, loadProposals, SIM_ROOT, withOverride } from './params.js';
import { registryMarkdown } from './registry.js';
import { summarize, toMarkdown } from './report.js';
import type { Scenario, SeedResult } from './run.js';
import { EXPERIMENTS } from './scenarios.js';
import { CHECK_SCENARIO, CHECK_SEEDS, checkMarkdown, evaluateChecks } from './check.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]!);
  });
  return out;
}

/** Hash aller Quelltexte, die das Ergebnis bestimmen (sim/src, backend/src/domain), für den Seed-Cache. */
function sourceHash(): string {
  const h = createHash('sha256');
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.ts')) h.update(p.slice(p.indexOf('src'))).update(readFileSync(p));
    }
  };
  walk(resolve(SIM_ROOT, 'src'));
  walk(resolve(SIM_ROOT, '../backend/src/domain'));
  return h.digest('hex');
}

/**
 * Seeds parallel ausführen. Mit `cacheDir` (Option --resume) wird jedes Seed-Ergebnis sofort gespeichert und bei
 * einem Neustart wiederverwendet; der Schlüssel umfasst Szenario, Parameter, Vorschläge, Seed und Quelltexte.
 */
async function runParallel(params: unknown, proposals: unknown, scenario: Scenario, cacheDir?: string): Promise<SeedResult[]> {
  const seeds = Array.from({ length: scenario.seeds }, (_, i) => `${scenario.seedPrefix ?? scenario.id}-${i + 1}`);
  const results: SeedResult[] = new Array(seeds.length);
  const threads = Math.max(1, Math.min(cpus().length, seeds.length));
  let next = 0;
  const workerUrl = new URL('./worker.ts', import.meta.url);
  const base = cacheDir ? createHash('sha256').update(JSON.stringify({ scenario, params, proposals, src: sourceHash() })).digest('hex').slice(0, 16) : '';
  if (cacheDir) mkdirSync(cacheDir, { recursive: true });
  const cacheFile = (seed: string) => join(cacheDir!, `${seed}.${base}.json`);
  async function lane() {
    while (next < seeds.length) {
      const i = next++;
      const f = cacheDir ? cacheFile(seeds[i]!) : '';
      if (cacheDir && existsSync(f)) {
        results[i] = JSON.parse(readFileSync(f, 'utf8')) as SeedResult;
        process.stderr.write('+');
        continue;
      }
      results[i] = await new Promise<SeedResult>((res, rej) => {
        const w = new Worker(workerUrl, { workerData: { params, proposals, scenario, seed: seeds[i] }, execArgv: ['--import', 'tsx'] });
        w.once('message', res);
        w.once('error', rej);
      });
      if (cacheDir) {
        writeFileSync(`${f}.tmp`, JSON.stringify(results[i]));
        renameSync(`${f}.tmp`, f);
      }
      process.stderr.write('.');
    }
  }
  await Promise.all(Array.from({ length: threads }, lane));
  process.stderr.write('\n');
  return results;
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'list' || !cmd) {
    for (const [id, e] of Object.entries(EXPERIMENTS)) console.log(`${id.padEnd(14)} ${e.scenario.days} d × ${e.scenario.seeds} Seeds  ${e.scenario.title}`);
    return;
  }
  const loaded = loadParams(arg('params'));
  const proposals = loadProposals(arg('proposals'));
  if (cmd === 'registry') {
    console.log(registryMarkdown(loaded, proposals));
    return;
  }
  if (cmd === 'check') {
    const exp = EXPERIMENTS[CHECK_SCENARIO]!;
    const scenario: Scenario = { ...structuredClone(exp.scenario), seeds: Number(arg('seeds') ?? CHECK_SEEDS) };
    const t0 = Date.now();
    process.stderr.write(`balance-check (${scenario.id}): ${scenario.days} Tage × ${scenario.seeds} Seeds `);
    const outDir = resolve(arg('out') ?? resolve(SIM_ROOT, 'out'));
    const results = await runParallel(loaded.data, proposals.data, scenario, process.argv.includes('--resume') ? resolve(outDir, 'balance-check-seeds') : undefined);
    const summary = summarize(scenario, results, {
      hypothesis: exp.hypothesis,
      overrides: {},
      paramsSource: arg('params-label') ?? loaded.path,
      paramsSha256: loaded.sha256,
      proposalsSha256: proposals.sha256,
    });
    const checks = evaluateChecks(summary);
    const md = `${checkMarkdown(summary, checks)}\nLaufzeit: ${Math.round((Date.now() - t0) / 1000)} s.\n`;
    const dir = resolve(arg('out') ?? resolve(SIM_ROOT, 'out'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, 'balance-check.md'), md);
    writeFileSync(resolve(dir, 'balance-check.json'), JSON.stringify({ checks, summary }, null, 2));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
    console.log(md);
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
    return;
  }
  if (cmd !== 'run') throw new Error(`Unbekannter Befehl: ${cmd}`);
  const ids = process.argv.slice(3).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
  const targets = ids.includes('all') ? Object.keys(EXPERIMENTS) : ids;
  for (const id of targets) {
    const exp = EXPERIMENTS[id];
    if (!exp) throw new Error(`Unbekanntes Szenario: ${id}`);
    const scenario: Scenario = structuredClone(exp.scenario);
    if (arg('seeds')) scenario.seeds = Number(arg('seeds'));
    // Bestätigungslauf mit anderen Seeds: --seed-prefix name
    if (arg('seed-prefix')) scenario.seedPrefix = arg('seed-prefix');
    if (arg('days')) {
      scenario.days = Number(arg('days'));
      scenario.checkpoints = scenario.checkpoints.filter((d) => d <= scenario.days);
      if (!scenario.checkpoints.includes(scenario.days)) scenario.checkpoints.push(scenario.days);
    }
    // Sim-Optionen überschreiben: --opt name=wert (true/false oder Zahl), z. B. --opt botRestart=true
    for (const kv of args('opt')) {
      const [k, v] = kv.split('=');
      (scenario.options as Record<string, unknown>)[k!] = v === 'true' ? true : v === 'false' ? false : Number(v);
    }
    const overrides: Record<string, number> = { ...(exp.overrides ?? {}) };
    for (const kv of args('set')) {
      const [k, v] = kv.split('=');
      overrides[k!] = Number(v);
    }
    let params = loaded.data;
    for (const [k, v] of Object.entries(overrides)) params = withOverride(params, k, v);
    const t0 = Date.now();
    process.stderr.write(`${id}: ${scenario.days} Tage × ${scenario.seeds} Seeds `);
    const results = await runParallel(params, proposals.data, scenario, process.argv.includes('--resume') ? resolve(arg('out') ?? resolve(SIM_ROOT, 'out'), id, 'seeds') : undefined);
    const summary = summarize(scenario, results, {
      hypothesis: exp.hypothesis,
      overrides,
      paramsSource: arg('params-label') ?? loaded.path,
      paramsSha256: loaded.sha256,
      proposalsSha256: proposals.sha256,
    });
    const dir = resolve(arg('out') ?? resolve(SIM_ROOT, 'out'), id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, 'summary.json'), JSON.stringify(summary, null, 2));
    writeFileSync(resolve(dir, 'summary.md'), toMarkdown(summary));
    process.stderr.write(`${id}: fertig in ${Math.round((Date.now() - t0) / 1000)} s → ${dir}\n`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
