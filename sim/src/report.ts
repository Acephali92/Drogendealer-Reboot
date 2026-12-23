/**
 * Aggregation über Seeds und Markdown-Ausgabe für docs/balancing/SIMULATION_RESULTS.md.
 * Alle Geldwerte in der Ausgabe in Euro (Parameter rechnen in Cent).
 */
import type { ProfileId } from './bots/profiles.js';
import { PROFILES } from './bots/profiles.js';
import { gini, mean, quantile, type Scenario, type SeedResult, sfr } from './run.js';
import { FAUCETS, SINKS } from './world.js';

export interface HandoverSummary {
  /** je Seed: erster Tag mit k < 1 und Spielerzahl an diesem Tag */
  firstDrop: Array<{ seed: string; day: number | null; players: number | null; kEnd: number }>;
  /** Median je 30-Tage-Abschnitt */
  byMonth: Array<{ day: number; players: number; routeCompetition: number; marketActivity: number; peakOnline: number; metShare: number; k: number }>;
}

export interface Summary {
  scenario: Scenario;
  hypothesis: string;
  overrides: Record<string, number>;
  paramsSource: string;
  paramsSha256: string;
  proposalsSha256: string;
  seeds: string[];
  determinismHashes: string[];
  invariantViolations: number;
  profiles: Record<
    string,
    {
      nwAt: Record<string, { p10: number; median: number; p90: number }>;
      milestones: Record<string, { reachedShare: number; medianDay: number | null }>;
      tripsPerDay: number;
      bustRate: number;
      avgMargin: number;
      incomeEur: Record<string, number>;
      stuckDays: number;
      recoveries: number;
      lossShare: number;
      laundering: {
        washedEur: number;
        confiscatedCashEur: number;
        confiscatedGoodsEur: number;
        loans: number;
        loanTakenShare: number;
        loanOpenEndEur: number;
        whiteShareEnd: number;
        papersHits: number;
        levelFinanzenMedian: number;
      };
    }
  >;
  population: { giniMedian: number; topToMedianMedian: number };
  /** Kennzahlen über ALLE Spieler eines Profils (beobachtet + Hintergrund), höhere Stichprobe */
  allPlayers: Record<
    string,
    {
      n: number;
      lossShare: number;
      /**
       * Anteil unter Startkapital ohne Spieler in der Schuldenfalle (B-14: offene Kredithai-Schuld und
       * Nettovermögen < 0 am Ende). PO-Entscheidung 2026-12-12: Wer zweimal komplett in der Schuldenfalle
       * landet, ist kein Balancing-Fehler und kann neu starten. Leitkennzahl des balance-checks.
       */
      lossShareExDebtTrap: number;
      debtTrapShare: number;
      stuckDaysMean: number;
      loanShare: number;
      loansMean: number;
      confiscatedShare: number;
      nwMedianEur: number;
    }
  >;
  /** Diagnose B-13: dauerhafte Abstürze unter das Startkapital je Profil (alle Spieler) */
  crashes: Record<
    string,
    {
      n: number;
      crashed: number;
      byControlShare: number;
      dayMedian: number;
      dayP25: number;
      dayP75: number;
      nwBeforeMedianEur: number;
      maxBustShareMedian: number;
      vehicles: Record<string, number>;
      everBelowShare: number;
      recoveredShare: number;
      /** nur dauerhaft Abgestürzte: Endvermögen (Median, P25, P75) */
      nwFinalMedianEur: number;
      nwFinalP25Eur: number;
      nwFinalP75Eur: number;
      /** dauerhaft Abgestürzte je Stadt am Laufende */
      cityEnd: Record<string, number>;
    }
  >;
  market: { priceRatioMean: number; priceRatioMin: number; priceRatioMax: number; scarceShareMean: number; volumePerDayEur: number; topMarkets: Array<{ key: string; volumeEur: number; priceRatio: number; scarce: number }>; goodShare: Record<string, number> };
  handover?: HandoverSummary;
  /** T-802: Planbarkeit (realisierter ÷ erwarteter Erlös je Handelsfahrt) nach `<Quelle>/<Ortskenntnis-Stufe>` */
  plan: Record<string, { n: number; p10: number; median: number; p90: number; meanAbsDev: number }>;
  /** T-802 (a), nur mit fairInfo */
  fair?: FairSummary;
  money: { supplyEndMedianEur: number; supplyGrowthLast30Pct: number; sinkFaucetRatio: number; ledgerEur: Record<string, number>; events: number };
}

export interface FairSummary {
  /** Klischee-Treue im laufenden Markt: Anteil der Stichproben (alle 6 Ticks) mit Rang ≤ 6 bzw. ≥ n − 5 */
  fidelity: Array<{ key: string; cls: string; share: number }>;
  fidelityMean: number;
  /** Tagesumsätze je Spieler/Stadt/Tag mit Handel: Quantile (€) und Anteil unter Schwellen */
  dayTurnover: { n: number; p10: number; p25: number; median: number; belowEur: Record<string, number> };
  /** Ortskenntnis am Laufende je Profil: Anteil Spieler mit höchster Stufe ≥ 1/2/3, Ø Städte ab Bekannt */
  knowledge: Record<string, { n: number; atLeast: [number, number, number]; knownCitiesMean: number }>;
}

const eur = (ct: number) => Math.round(ct / 100);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function planStats(results: SeedResult[]): Summary['plan'] {
  const by: Record<string, number[]> = {};
  for (const r of results) for (const [k, v] of Object.entries(r.plan ?? {})) (by[k] ??= []).push(...v);
  const out: Summary['plan'] = {};
  for (const [k, xs] of Object.entries(by).sort()) {
    out[k] = { n: xs.length, p10: r3(quantile(xs, 0.1)), median: r3(quantile(xs, 0.5)), p90: r3(quantile(xs, 0.9)), meanAbsDev: r3(mean(xs.map((x) => Math.abs(x - 1)))) };
  }
  return out;
}

function fairStats(results: SeedResult[]): FairSummary | undefined {
  const rs = results.filter((r) => r.fair);
  if (!rs.length) return undefined;
  const fid = new Map<string, { cls: string; hit: number; n: number }>();
  for (const r of rs) for (const [k, f] of Object.entries(r.fair!.fidelity)) {
    const a = fid.get(k) ?? { cls: f.cls, hit: 0, n: 0 };
    a.hit += f.hit;
    a.n += f.n;
    fid.set(k, a);
  }
  const fidelity = [...fid].map(([key, f]) => ({ key, cls: f.cls, share: r3(f.n ? f.hit / f.n : 0) })).sort((a, b) => a.share - b.share || a.key.localeCompare(b.key));
  const tv = rs.flatMap((r) => r.fair!.dayTurnoverCt);
  const belowEur: Record<string, number> = {};
  for (const e of [50, 100, 200, 500, 1000]) belowEur[e] = r3(tv.filter((x) => x < e * 100).length / Math.max(1, tv.length));
  const knowledge: FairSummary['knowledge'] = {};
  const byProf: Record<string, Array<{ maxLevel: number; known: number }>> = {};
  for (const r of rs) for (const k of r.fair!.knowledge) (byProf[k.profile] ??= []).push(k);
  for (const [id, xs] of Object.entries(byProf).sort()) {
    const share = (l: number) => r3(xs.filter((x) => x.maxLevel >= l).length / xs.length);
    knowledge[id] = { n: xs.length, atLeast: [share(1), share(2), share(3)], knownCitiesMean: Math.round(mean(xs.map((x) => x.known)) * 10) / 10 };
  }
  return {
    fidelity,
    fidelityMean: r3(mean(fidelity.map((f) => f.share))),
    dayTurnover: { n: tv.length, p10: eur(quantile(tv, 0.1)), p25: eur(quantile(tv, 0.25)), median: eur(quantile(tv, 0.5)), belowEur },
    knowledge,
  };
}

const MILESTONES: Array<[string, (r: SeedResult['tracked'][number]) => number | null]> = [
  ['Kleinwagen', (r) => r.milestones['vehicle:kleinwagen'] ?? null],
  ['Transporter', (r) => r.milestones['vehicle:transporter'] ?? null],
  ['LKW', (r) => r.milestones['vehicle:lkw'] ?? null],
  ['NW ≥ 50 000 €', (r) => firstDay(r.nw, 5_000_000)],
  ['NW ≥ 500 000 €', (r) => firstDay(r.nw, 50_000_000)],
  ['NW ≥ 5 Mio. €', (r) => firstDay(r.nw, 500_000_000)],
  ['Finanzen L2 (W1)', (r) => r.milestones['finanzen:2'] ?? null],
  ['Finanzen L10 (W3)', (r) => r.milestones['finanzen:10'] ?? null],
  ['Finanzen L15 (W4)', (r) => r.milestones['finanzen:15'] ?? null],
];

function firstDay(series: number[], threshold: number): number | null {
  const i = series.findIndex((v) => v >= threshold);
  return i < 0 ? null : i + 1;
}

export function summarize(
  sc: Scenario,
  results: SeedResult[],
  meta: { hypothesis: string; overrides: Record<string, number>; paramsSource: string; paramsSha256: string; proposalsSha256: string },
): Summary {
  const profiles: Summary['profiles'] = {};
  for (const id of sc.tracked) {
    const rs = results.flatMap((r) => r.tracked.filter((t) => t.profile === id));
    const nwAt: Summary['profiles'][string]['nwAt'] = {};
    for (const d of sc.checkpoints) {
      const xs = rs.map((r) => r.nw[d - 1]!).filter((x) => x !== undefined);
      nwAt[`Tag ${d}`] = { p10: eur(quantile(xs, 0.1)), median: eur(quantile(xs, 0.5)), p90: eur(quantile(xs, 0.9)) };
    }
    const milestones: Summary['profiles'][string]['milestones'] = {};
    for (const [name, f] of MILESTONES) {
      const days = rs.map(f).filter((x): x is number => x !== null);
      milestones[name] = { reachedShare: days.length / rs.length, medianDay: days.length ? Math.round(quantile(days, 0.5) * 10) / 10 : null };
    }
    const income: Record<string, number> = {};
    for (const k of [...FAUCETS, ...SINKS]) income[k] = eur(mean(rs.map((r) => r.ledger[k])));
    const trips = mean(rs.map((r) => r.trips));
    profiles[id] = {
      nwAt,
      milestones,
      tripsPerDay: Math.round((trips / sc.days) * 100) / 100,
      bustRate: Math.round((mean(rs.map((r) => r.busts)) / Math.max(1, trips)) * 1000) / 1000,
      avgMargin: Math.round(mean(rs.map((r) => r.avgMargin)) * 1000) / 1000,
      incomeEur: income,
      stuckDays: Math.round(mean(rs.map((r) => r.stuckDays)) * 10) / 10,
      recoveries: Math.round(mean(rs.map((r) => r.recoveries)) * 100) / 100,
      lossShare: rs.filter((r) => r.nw.at(-1)! < 200_000).length / rs.length,
      laundering: {
        washedEur: eur(mean(rs.map((r) => r.washedCt))),
        confiscatedCashEur: eur(mean(rs.map((r) => r.confiscatedCashCt))),
        confiscatedGoodsEur: eur(mean(rs.map((r) => r.confiscatedGoodsCt))),
        loans: Math.round(mean(rs.map((r) => r.loans)) * 100) / 100,
        loanTakenShare: rs.filter((r) => r.loans > 0).length / rs.length,
        loanOpenEndEur: eur(mean(rs.map((r) => r.loanOpenEnd))),
        whiteShareEnd: Math.round(quantile(rs.map((r) => { const gross = r.nw.at(-1)! + r.loanOpenEnd; return gross > 0 ? r.bankEnd / gross : 0; }), 0.5) * 100) / 100,
        papersHits: Math.round(mean(rs.map((r) => r.papersHits)) * 100) / 100,
        levelFinanzenMedian: quantile(rs.map((r) => r.levelFinanzen), 0.5),
      },
    };
  }
  const ginis = results.map((r) => gini(r.population.nwFinal));
  const topMed = results.map((r) => Math.max(...r.population.nwFinal) / Math.max(1, quantile(r.population.nwFinal, 0.5)));
  const priceRatios = results.flatMap((r) => r.market.dailyPriceRatio);
  const perMarketKeys = Object.keys(results[0]!.market.perMarket);
  const topMarkets = perMarketKeys
    .map((key) => ({
      key,
      volumeEur: eur(mean(results.map((r) => r.market.perMarket[key]!.volumeCt)) / sc.days),
      priceRatio: Math.round(mean(results.map((r) => r.market.perMarket[key]!.priceRatio)) * 1000) / 1000,
      scarce: Math.round(mean(results.map((r) => r.market.perMarket[key]!.scarce)) * 1000) / 1000,
    }))
    .sort((a, b) => b.volumeEur - a.volumeEur)
    .slice(0, 8);
  // Umsatzanteil je Ware über alle Märkte (B-2: Warendominanz)
  const byGood: Record<string, number> = {};
  for (const r of results) for (const [key, m] of Object.entries(r.market.perMarket)) byGood[key.split('/')[1]!] = (byGood[key.split('/')[1]!] ?? 0) + m.volumeCt;
  const totalVol = Object.values(byGood).reduce((a, b) => a + b, 0);
  const goodShare = Object.fromEntries(
    Object.entries(byGood)
      .sort((a, b) => b[1] - a[1])
      .map(([g, v]) => [g, totalVol ? Math.round((v / totalVol) * 1000) / 1000 : 0]),
  );
  const ledger: Record<string, number> = {};
  for (const k of [...FAUCETS, ...SINKS]) ledger[k] = eur(mean(results.map((r) => r.ledger[k])));
  const supplyEnd = results.map((r) => r.moneySupply.at(-1)!);
  const growth = results.map((r) => {
    const n = r.moneySupply.length;
    const a = r.moneySupply[Math.max(0, n - 31)]!;
    return a ? (r.moneySupply[n - 1]! / a - 1) * 100 : 0;
  });
  let handover: HandoverSummary | undefined;
  if (results[0]!.handover.length) {
    const firstDrop = results.map((r) => {
      const d = r.handover.find((h) => h.k < 1);
      return { seed: r.seed, day: d?.day ?? null, players: d?.players ?? null, kEnd: r.handover.at(-1)!.k };
    });
    const byMonth: HandoverSummary['byMonth'] = [];
    for (let end = 30; end <= sc.days; end += 30) {
      const xs = results.flatMap((r) => r.handover.filter((h) => h.day > end - 30 && h.day <= end));
      const med = (f: (h: (typeof xs)[number]) => number) => Math.round(quantile(xs.map(f), 0.5) * 100) / 100;
      byMonth.push({ day: end, players: med((h) => h.players), routeCompetition: med((h) => h.routeCompetition), marketActivity: med((h) => h.marketActivity), peakOnline: med((h) => h.peakOnline), metShare: Math.round((xs.filter((h) => h.met).length / xs.length) * 100) / 100, k: med((h) => h.k) });
    }
    handover = { firstDrop, byMonth };
  }
  return {
    scenario: sc,
    ...meta,
    handover,
    seeds: results.map((r) => r.seed),
    determinismHashes: results.map((r) => r.stateHash),
    invariantViolations: results.reduce((a, r) => a + r.invariantViolations.length, 0),
    profiles,
    population: { giniMedian: Math.round(quantile(ginis, 0.5) * 1000) / 1000, topToMedianMedian: Math.round(quantile(topMed, 0.5) * 10) / 10 },
    allPlayers: allPlayerStats(results),
    crashes: crashStats(results),
    plan: planStats(results),
    fair: fairStats(results),
    market: {
      priceRatioMean: Math.round(mean(priceRatios) * 1000) / 1000,
      priceRatioMin: Math.round(Math.min(...priceRatios) * 1000) / 1000,
      priceRatioMax: Math.round(Math.max(...priceRatios) * 1000) / 1000,
      scarceShareMean: Math.round(mean(results.flatMap((r) => r.market.dailyScarce)) * 1000) / 1000,
      volumePerDayEur: eur(mean(results.flatMap((r) => r.market.dailyVolumeCt))),
      topMarkets,
      goodShare,
    },
    money: {
      supplyEndMedianEur: eur(quantile(supplyEnd, 0.5)),
      supplyGrowthLast30Pct: Math.round(quantile(growth, 0.5) * 10) / 10,
      sinkFaucetRatio: Math.round(sfr(sumLedgers(results)) * 1000) / 1000,
      ledgerEur: ledger,
      events: Math.round(mean(results.map((r) => r.events))),
    },
  };
}

function allPlayerStats(results: SeedResult[]): Summary['allPlayers'] {
  const by: Record<string, { nw: number[]; stuck: number[]; loans: number[]; conf: number[]; trap: boolean[] }> = {};
  for (const r of results) {
    const pop = r.population;
    pop.profiles.forEach((id, i) => {
      const b = (by[id] ??= { nw: [], stuck: [], loans: [], conf: [], trap: [] });
      b.trap.push((pop.debtEnd?.[i] ?? 0) > 0 && pop.nwFinal[i]! < 0);
      b.nw.push(pop.nwFinal[i]!);
      b.stuck.push(pop.stuckDays[i]!);
      b.loans.push(pop.loans[i]!);
      b.conf.push(pop.confiscations[i]!);
    });
  }
  const out: Summary['allPlayers'] = {};
  for (const [id, b] of Object.entries(by)) {
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    const nonTrap = b.nw.filter((_, i) => !b.trap[i]);
    out[id] = {
      n: b.nw.length,
      lossShare: Math.round((b.nw.filter((x) => x < 200_000).length / b.nw.length) * 1000) / 1000,
      lossShareExDebtTrap: nonTrap.length ? r3(nonTrap.filter((x) => x < 200_000).length / nonTrap.length) : 0,
      debtTrapShare: r3(b.trap.filter(Boolean).length / b.nw.length),
      stuckDaysMean: Math.round(mean(b.stuck) * 10) / 10,
      loanShare: Math.round((b.loans.filter((x) => x > 0).length / b.nw.length) * 1000) / 1000,
      loansMean: Math.round(mean(b.loans) * 100) / 100,
      confiscatedShare: Math.round((b.conf.filter((x) => x > 0).length / b.nw.length) * 1000) / 1000,
      nwMedianEur: eur(quantile(b.nw, 0.5)),
    };
  }
  return out;
}

function crashStats(results: SeedResult[]): Summary['crashes'] {
  const by: Record<string, SeedResult['population']['crash']> = {};
  for (const r of results) r.population.profiles.forEach((id, i) => (by[id] ??= []).push(r.population.crash[i]!));
  const out: Summary['crashes'] = {};
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  for (const [id, cs] of Object.entries(by)) {
    const crashed = cs.filter((c) => c.day !== null);
    const days = crashed.map((c) => c.day!);
    const vehicles: Record<string, number> = {};
    for (const c of crashed) vehicles[c.maxBustVehicle ?? 'Bahn'] = (vehicles[c.maxBustVehicle ?? 'Bahn'] ?? 0) + 1;
    const ever = cs.filter((c) => c.everBelow);
    out[id] = {
      n: cs.length,
      crashed: crashed.length,
      byControlShare: crashed.length ? r3(crashed.filter((c) => c.byControl).length / crashed.length) : 0,
      dayMedian: days.length ? Math.round(quantile(days, 0.5)) : 0,
      dayP25: days.length ? Math.round(quantile(days, 0.25)) : 0,
      dayP75: days.length ? Math.round(quantile(days, 0.75)) : 0,
      nwBeforeMedianEur: crashed.length ? Math.round(quantile(crashed.map((c) => c.nwBeforeCrashEur ?? 0), 0.5)) : 0,
      maxBustShareMedian: crashed.length ? r3(quantile(crashed.map((c) => c.maxBustShare), 0.5)) : 0,
      vehicles,
      everBelowShare: r3(ever.length / cs.length),
      recoveredShare: ever.length ? r3(ever.filter((c) => c.day === null).length / ever.length) : 0,
      nwFinalMedianEur: crashed.length ? Math.round(quantile(crashed.map((c) => c.nwFinalEur), 0.5)) : 0,
      nwFinalP25Eur: crashed.length ? Math.round(quantile(crashed.map((c) => c.nwFinalEur), 0.25)) : 0,
      nwFinalP75Eur: crashed.length ? Math.round(quantile(crashed.map((c) => c.nwFinalEur), 0.75)) : 0,
      cityEnd: Object.fromEntries(
        Object.entries(crashed.reduce<Record<string, number>>((a, c) => ((a[c.cityEnd] = (a[c.cityEnd] ?? 0) + 1), a), {})).sort((x, y) => y[1] - x[1]),
      ),
    };
  }
  return out;
}

function sumLedgers(results: SeedResult[]) {
  const acc = { ...results[0]!.ledger };
  for (const k of Object.keys(acc) as Array<keyof typeof acc>) acc[k] = results.reduce((a, r) => a + r.ledger[k], 0);
  return acc;
}

const fmt = (n: number) => n.toLocaleString('de-DE');

export function toMarkdown(s: Summary): string {
  const L: string[] = [];
  const sc = s.scenario;
  L.push(`### ${sc.id} – ${sc.title}`);
  L.push('');
  L.push(`- **Hypothese:** ${s.hypothesis}`);
  L.push(`- **Setup:** ${sc.background} Hintergrundspieler + je 1 beobachteter Bot A–E, ${sc.days} Tage, ${s.seeds.length} Seeds. Erweiterungen: Wirtschaft ${sc.options.economyExt ? 'an' : 'aus'}, NPC-Händler F-NPC-01 ${sc.options.npc ? `an (k = ${sc.options.npcIntensity})` : 'aus'}, Kundenbindung/Polizeidruck ${sc.options.npcExt ? 'an' : 'aus'}, Sicherheitsnetz ${sc.options.safetyNet ? 'an' : 'aus'}, Beschlagnahme bei Kontrolle ${Math.round((sc.options.confiscationShare ?? 1) * 100)} % der Ladung, Organisationskosten F-PRG-01 ${sc.options.wealthSink ? 'an' : 'aus'}${sc.options.adr023 ? `, **ADR-023** (Totalbeschlagnahme Ware + Bargeld): Wäsche ${sc.options.laundering ? 'an' : 'aus'}, Kredithai ${sc.options.loanShark ? 'an' : 'aus'}` : ''}.`);
  if (Object.keys(s.overrides).length) L.push(`- **Geänderter Parameter:** ${Object.entries(s.overrides).map(([k, v]) => `\`${k}\` = ${v}`).join(', ')}`);
  L.push(`- **Parameter:** \`${s.paramsSource}\` (SHA-256 \`${s.paramsSha256.slice(0, 12)}…\`), Vorschläge \`sim/proposals.toml\` (\`${s.proposalsSha256.slice(0, 12)}…\`). Invariantenverletzungen: **${s.invariantViolations}**.`);
  L.push('');
  L.push('**Nettovermögen [gemessen]** (Median, in Klammern P10–P90, Euro)');
  L.push('');
  const cps = Object.keys(s.profiles[sc.tracked[0]!]!.nwAt);
  L.push(`| Profil | ${cps.join(' | ')} |`);
  L.push(`|---|${cps.map(() => '---:').join('|')}|`);
  for (const id of sc.tracked) {
    const pr = s.profiles[id]!;
    L.push(`| ${id} ${PROFILES[id as ProfileId].name} | ${cps.map((c) => `${fmt(pr.nwAt[c]!.median)} (${fmt(pr.nwAt[c]!.p10)}–${fmt(pr.nwAt[c]!.p90)})`).join(' | ')} |`);
  }
  L.push('');
  L.push('**Meilensteine [gemessen]** (Anteil der Seeds, die ihn erreichen · Median-Tag)');
  L.push('');
  const ms = Object.keys(s.profiles[sc.tracked[0]!]!.milestones);
  L.push(`| Profil | ${ms.join(' | ')} |`);
  L.push(`|---|${ms.map(() => '---').join('|')}|`);
  for (const id of sc.tracked) {
    const pr = s.profiles[id]!;
    L.push(`| ${id} | ${ms.map((m) => { const x = pr.milestones[m]!; return x.reachedShare ? `${Math.round(x.reachedShare * 100)} % · Tag ${x.medianDay}` : '–'; }).join(' | ')} |`);
  }
  L.push('');
  L.push('**Verhalten und Risiko [gemessen]** (Mittel je beobachtetem Bot)');
  L.push('');
  L.push('| Profil | Fahrten/Tag | Kontrollquote je Fahrt | Ø Marge je Handel | Einnahmen Verkauf € | Einkauf € | Reisekosten € | Strafen, Bestechung, Tilgung, Organisation, Beschlagnahme, Wäsche € | Sackgassen-Tage | Neustarts | Ende < Startkapital |');
  L.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const id of sc.tracked) {
    const pr = s.profiles[id]!;
    const i = pr.incomeEur;
    L.push(`| ${id} | ${pr.tripsPerDay} | ${(pr.bustRate * 100).toFixed(1)} % | ${(pr.avgMargin * 100).toFixed(0)} % | ${fmt(i.sale!)} | ${fmt(i.purchase!)} | ${fmt(i.fuel! + i.train!)} | ${fmt(i.fine! + i.bribe! + i.debtRepay! + i.orgCost! + i.confiscation! + i.washFee! + i.papers!)} | ${pr.stuckDays} | ${pr.recoveries} | ${Math.round(pr.lossShare * 100)} % |`);
  }
  L.push('');
  if (sc.options.adr023) {
    L.push('**Wäsche, Beschlagnahme, Kredithai [gemessen]** (Mittel je beobachtetem Bot; Weißgeld-Anteil = Median Konto ÷ Bruttovermögen am Ende)');
    L.push('');
    L.push('| Profil | gewaschen € | Waschgebühren € | beschlagnahmtes Bargeld € | beschlagnahmte Ware (P_base) € | Kredite | Anteil mit Kredit | offene Kreditschuld Ende € | Weißgeld-Anteil | Finanzen-Level (Median) | Papers |');
    L.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const id of sc.tracked) {
      const x = s.profiles[id]!.laundering;
      L.push(`| ${id} | ${fmt(x.washedEur)} | ${fmt(s.profiles[id]!.incomeEur.washFee!)} | ${fmt(x.confiscatedCashEur)} | ${fmt(x.confiscatedGoodsEur)} | ${x.loans} | ${Math.round(x.loanTakenShare * 100)} % | ${fmt(x.loanOpenEndEur)} | ${Math.round(x.whiteShareEnd * 100)} % | ${x.levelFinanzenMedian} | ${x.papersHits} |`);
    }
    L.push('');
  }
  L.push('**Alle Spieler je Profil [gemessen]** (beobachtete + Hintergrund-Bots, Stand letzter Tag; Leitkennzahl für den Sackgassen-Nachweis)');
  L.push('');
  L.push('| Profil | n | unter Startkapital | davon in Schuldenfalle (B-14) | unter Startkapital ohne Schuldenfalle | Ø Sackgassen-Tage | mit Beschlagnahme | mit Kredit | Ø Kredite | NW Median € |');
  L.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    const a = s.allPlayers[id];
    if (!a) continue;
    L.push(`| ${id} ${PROFILES[id as ProfileId].name} | ${a.n} | ${Math.round(a.lossShare * 100)} % | ${Math.round((a.debtTrapShare ?? 0) * 100)} % | **${Math.round((a.lossShareExDebtTrap ?? a.lossShare) * 100)} %** | ${a.stuckDaysMean} | ${Math.round(a.confiscatedShare * 100)} % | ${Math.round(a.loanShare * 100)} % | ${a.loansMean} | ${fmt(a.nwMedianEur)} |`);
  }
  L.push('');
  L.push('**Abstürze unter Startkapital [gemessen]** (Diagnose B-13, alle Spieler: dauerhaft = bis Laufende nicht mehr darüber; „durch Kontrolle“ = Beschlagnahme am Absturztag oder Vortag)');
  L.push('');
  L.push('| Profil | n | dauerhaft abgestürzt | davon durch Kontrolle | Absturztag Median (P25–P75) | NW am Vortag Median € | größter Beschlagnahme-Verlust (Median, Anteil NW) | Fahrzeug beim größten Verlust | je unter Startkapital | davon erholt | Endvermögen der Abgestürzten € (Median, P25–P75) |');
  L.push('|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|');
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    const c = s.crashes?.[id];
    if (!c) continue;
    const veh = Object.entries(c.vehicles).sort((a, b) => b[1] - a[1]).map(([v, k]) => `${v} ${k}`).join(', ') || '–';
    L.push(`| ${id} | ${c.n} | ${c.crashed} | ${Math.round(c.byControlShare * 100)} % | ${c.crashed ? `${c.dayMedian} (${c.dayP25}–${c.dayP75})` : '–'} | ${c.crashed ? fmt(c.nwBeforeMedianEur) : '–'} | ${c.crashed ? Math.round(c.maxBustShareMedian * 100) + ' %' : '–'} | ${veh} | ${Math.round(c.everBelowShare * 100)} % | ${Math.round(c.recoveredShare * 100)} % | ${c.crashed ? `${fmt(c.nwFinalMedianEur)} (${fmt(c.nwFinalP25Eur)}–${fmt(c.nwFinalP75Eur)})` : '–'} |`);
  }
  L.push('');
  L.push('**Markt und Geldmenge [gemessen]**');
  L.push('');
  L.push(`- Preisniveau P/P* (Tagesmittel über alle Märkte): Ø ${s.market.priceRatioMean}, Spanne ${s.market.priceRatioMin}–${s.market.priceRatioMax}. Anteil knapper Markt-Ticks: ${(s.market.scarceShareMean * 100).toFixed(1)} %. Marktereignisse je Lauf: ${s.money.events}.`);
  L.push(`- Handelsvolumen: ${fmt(s.market.volumePerDayEur)} € pro Tag. Geldmenge am Ende (Median): ${fmt(s.money.supplyEndMedianEur)} €, Wachstum in den letzten 30 Tagen: ${s.money.supplyGrowthLast30Pct} %. Senken/Quellen (SFR): ${s.money.sinkFaucetRatio}.`);
  L.push(`- Ungleichheit am Ende (alle Spieler): Gini ${s.population.giniMedian}, reichster Spieler ÷ Median ${s.population.topToMedianMedian}.`);
  if (s.handover) {
    L.push('');
    L.push('**Rückbau der NPC-Händler F-NPC-04 [gemessen]** (Median je 30-Tage-Abschnitt; Ziel-Verfügbarkeit PvP nicht simuliert → als erfüllt angenommen)');
    L.push('');
    L.push('| bis Tag | Spieler | Routen-Konkurrenz | Marktaktivität | Spitzen-Online | Anteil erfüllter Tage | k |');
    L.push('|---:|---:|---:|---:|---:|---:|---:|');
    for (const m of s.handover.byMonth) L.push(`| ${m.day} | ${m.players} | ${m.routeCompetition} | ${m.marketActivity} | ${m.peakOnline} | ${Math.round(m.metShare * 100)} % | ${m.k} |`);
    L.push('');
    L.push(`Erster Rückgang von k je Seed: ${s.handover.firstDrop.map((f) => (f.day ? `Tag ${f.day} bei ${f.players} Spielern` : 'kein Rückgang')).join('; ')}. k am Ende: ${s.handover.firstDrop.map((f) => f.kEnd).join(', ')}.`);
    L.push('');
  }
  if (Object.keys(s.plan).length) {
    L.push('');
    L.push('**Planbarkeit (T-802) [gemessen]:** realisierter ÷ erwarteter Erlös je Handelsfahrt nach Schätzquelle/Ortskenntnis-Stufe (local = Vollwissen bzw. Ziel = Standort)');
    L.push('');
    L.push('| Quelle/Stufe | Fahrten | P10 | Median | P90 | Ø \\|Abweichung\\| |');
    L.push('|---|---:|---:|---:|---:|---:|');
    for (const [k, v] of Object.entries(s.plan)) L.push(`| ${k} | ${v.n} | ${v.p10} | ${v.median} | ${v.p90} | ${v.meanAbsDev} |`);
  }
  if (s.fair) {
    const f = s.fair;
    L.push('');
    L.push(`**Marktwissen (T-802, fairInfo) [gemessen]:** Klischee-Treue im laufenden Markt Ø ${f.fidelityMean} über ${f.fidelity.length} Klischees; schwächste: ${f.fidelity.slice(0, 6).map((x) => `\`${x.key}\` (${x.cls}) ${x.share}`).join(', ')}.`);
    L.push(`- Tagesumsatz je Spieler, Stadt und Handelstag: Median ${fmt(f.dayTurnover.median)} €, P25 ${fmt(f.dayTurnover.p25)} €, P10 ${fmt(f.dayTurnover.p10)} €; unter 50/100/200/500/1 000 €: ${Object.values(f.dayTurnover.belowEur).map((x) => `${Math.round(x * 1000) / 10} %`).join(' / ')} (n = ${f.dayTurnover.n}).`);
    L.push(`- Ortskenntnis am Ende (Anteil Spieler mit höchster Stufe ≥ Bekannt / Stammkunde / Einheimisch; Ø Städte ab Bekannt): ${Object.entries(f.knowledge).map(([id, k]) => `${id} ${k.atLeast.map((x) => `${Math.round(x * 100)} %`).join('/')}, ${k.knownCitiesMean}`).join('; ')}.`);
  }
  L.push(`- Umsatzanteil je Ware: ${Object.entries(s.market.goodShare).map(([g, v]) => `${g} ${(v * 100).toFixed(0)} %`).join(', ')}.`);
  L.push(`- Umsatzstärkste Märkte: ${s.market.topMarkets.slice(0, 5).map((m) => `\`${m.key}\` ${fmt(m.volumeEur)} €/Tag (P/P* ${m.priceRatio}, knapp ${(m.scarce * 100).toFixed(0)} %)`).join('; ')}.`);
  L.push('');
  return L.join('\n');
}
