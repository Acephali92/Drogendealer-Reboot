/**
 * Golden Vectors: Die Übergangs-Formelschicht (src/model) muss die Beispielwerte von Agent 2
 * (verify.py, EX-*) exakt reproduzieren. Quelle der Sollwerte: JSON-Export von verify.py
 * (ENV SIM_GOLDEN oder docs/game-design/golden.json). Fehlen Parameter oder Sollwerte,
 * wird die Suite mit Hinweis übersprungen.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { equilibriumPrice, demand, halfLife, marketPrice, noiseStep, refStock, stockAfter, supplyLevel, targetStock, ticksPerHour } from '../src/model/economy.js';
import { buyCost, carryCapacity, sellRevenue, spoiledQuantity, spread, tradeHeat, bonus } from '../src/model/trade.js';
import { availability, bust, controlProbability, distance, fuelCost, heatDecay, level, trainCost, travelTicks, xpForLevel, xpHandel, xpSchmuggel } from '../src/model/travel.js';
import { loadParams, paramsAvailable, REPO_ROOT } from '../src/params.js';
import { normal, uniform } from '../src/rng.js';
import { knowledgeDays, knowledgeLevel, knowledgeTradeDay, reputation, trendLabel, trendSnapshotTick } from '../src/model/knowledge.js';
import { handoverRun, npcEquilibrium, npcRouteFlow } from '../src/model/npc.js';
import { dailyCap, gamblingRate, loanShark, loanSharkEligible, loanSharkRepay, loanSharkRepayTotal, papersConfiscation, tiers, wash as washTier } from '../src/model/laundering.js';

// SIM_GOLDEN setzt test/golden-setup.ts (Export aus verify.py) oder der Aufrufer
const goldenPath = resolve(process.env.SIM_GOLDEN ?? resolve(REPO_ROOT, 'docs/game-design/golden.json'));
const ready = paramsAvailable() && existsSync(goldenPath);
if (!ready) console.warn(`[golden] übersprungen: parameters.toml oder ${goldenPath} fehlt (Agent 2, docs/game-design/).`);

const r = (x: number, nd = 4) => Math.round(x * 10 ** nd) / 10 ** nd;

describe.skipIf(!ready)('Golden Vectors (Agent 2, verify.py)', () => {
  const p = ready ? loadParams().data : (undefined as never);
  const G: Record<string, Record<string, number | string>> = ready ? JSON.parse(readFileSync(goldenPath, 'utf8')) : {};
  const ex = (id: string, actual: Record<string, number | string>) => {
    const exp = G[id];
    expect(exp, `${id} fehlt in golden.json`).toBeDefined();
    for (const [k, v] of Object.entries(exp!)) {
      if (typeof v === 'number') expect(actual[k], `${id}.${k}`).toBeCloseTo(v, 6);
      else if (typeof v === 'boolean') expect(actual[k], `${id}.${k}`).toBe(v);
      else expect(actual[k], `${id}.${k}`).toBe(v);
    }
  };

  it('EX-GLB-01 RNG', () => ex('EX-GLB-01', { U: r(uniform('demo-server', 1, 'berlin/gras'), 6), Z: r(normal('demo-server', 1, 'berlin/gras'), 6) }));

  it('EX-ECO-01 Gleichgewichtspreise', () => {
    const a = equilibriumPrice(p, 'amsterdam', 'gras');
    const m = equilibriumPrice(p, 'muenchen', 'gras');
    ex('EX-ECO-01', { P_amsterdam: r(a, 2), P_muenchen: r(m, 2), ratio: r(m / a) });
  });

  it('EX-ECO-02 Markttiefe', () => {
    const St = targetStock(p, 'rotterdam', 'kokain');
    ex('EX-ECO-02', {
      D: r(demand(p, 'rotterdam', 'kokain')),
      A: r(supplyLevel(p, 'rotterdam', 'kokain')),
      S_ref: r(refStock(p, 'rotterdam', 'kokain'), 2),
      S_target: r(St, 2),
      P: r(marketPrice(p, 'rotterdam', 'kokain', St), 2),
    });
  });

  it('EX-ECO-03 Erholung', () => {
    const St = targetStock(p, 'rotterdam', 'kokain');
    const S0 = St - 200;
    const S34 = stockAfter(p, S0, St, 34);
    const S144 = stockAfter(p, S0, St, 144);
    const P = (S: number) => r(marketPrice(p, 'rotterdam', 'kokain', S), 2);
    ex('EX-ECO-03', { S0: r(S0, 2), P0: P(S0), S34: r(S34, 2), P34: P(S34), S144: r(S144, 2), P144: P(S144) });
  });

  it('EX-ECO-04 Halbwertszeit', () => {
    const t = halfLife(p.economy.reversion_rate);
    ex('EX-ECO-04', { ticks: r(t, 2), hours: r(t / ticksPerHour(p), 2) });
  });

  it('EX-ECO-05 Razzia', () => {
    const St = targetStock(p, 'berlin', 'gras');
    const S1 = St * p.events.razzia!.stock_shock;
    const p0 = marketPrice(p, 'berlin', 'gras', St);
    const p1 = marketPrice(p, 'berlin', 'gras', S1);
    ex('EX-ECO-05', { S_target: r(St, 2), S_after: r(S1, 2), P_before: r(p0, 2), P_after: r(p1, 2), factor: r(p1 / p0) });
  });

  it('EX-ECO-06 Rauschen', () => {
    const x1 = noiseStep(p, 0.02, p.goods.gras!.volatility, -1);
    ex('EX-ECO-06', { x1: r(x1, 6), N: r(Math.exp(x1), 6) });
  });

  it('EX-TRD-01…03 Kauf, Verkauf, Rund-Trip', () => {
    const buy = buyCost(p, 'rotterdam', 'kokain', { S: targetStock(p, 'rotterdam', 'kokain'), x: 0 }, 200);
    ex('EX-TRD-01', { cost: buy.cost, avg: r(buy.cost / 200, 2), S_after: r(buy.S, 2) });
    const sell = sellRevenue(p, 'muenchen', 'kokain', { S: targetStock(p, 'muenchen', 'kokain'), x: 0 }, 200);
    ex('EX-TRD-02', { revenue: sell.revenue, avg: r(sell.revenue / 200, 2), S_after: r(sell.S, 2) });
    const back = sellRevenue(p, 'rotterdam', 'kokain', { S: buy.S, x: 0 }, 200);
    ex('EX-TRD-03', { cost: buy.cost, revenue: back.revenue, loss: buy.cost - back.revenue });
  });

  it('EX-TRD-04…06 Verderb, Heat, Kapazität', () => {
    ex('EX-TRD-04', { Q_day: spoiledQuantity(p, 100, 'pilze', 144), Q_week: spoiledQuantity(p, 100, 'pilze', 1008) });
    ex('EX-TRD-05', { H: r(tradeHeat(p, 0, 1126303, 'kokain')) });
    const cap = carryCapacity(p, 'kleinwagen');
    ex('EX-TRD-06', { capacity: cap, max_gras: Math.floor(cap / p.goods.gras!.volume), max_kokain: Math.floor(cap / p.goods.kokain!.volume) });
  });

  it('EX-CTY-01…03 Städte', () => {
    ex('EX-CTY-01', {
      D: r(demand(p, 'berlin', 'ecstasy')),
      S_ref: r(refStock(p, 'berlin', 'ecstasy'), 2),
      S_target: r(targetStock(p, 'berlin', 'ecstasy'), 2),
      P_eq: r(equilibriumPrice(p, 'berlin', 'ecstasy'), 2),
    });
    ex('EX-CTY-02', { H_muenchen: r(heatDecay(p, 50, 'muenchen', 144), 2), H_amsterdam: r(heatDecay(p, 50, 'amsterdam', 144), 2) });
    const S = targetStock(p, 'rotterdam', 'kokain') - 200;
    const ref = refStock(p, 'rotterdam', 'kokain');
    ex('EX-CTY-03', { v: r(S / ref), label: availability(S, ref) });
  });

  it('EX-TRV-01…04 Reisen und Kontrollen', () => {
    const d = distance(p, 'berlin', 'hamburg');
    ex('EX-TRV-01', {
      T_car: travelTicks(p, d, p.vehicles.kleinwagen!.speed),
      fuel: fuelCost(p, d, 'kleinwagen', 'berlin'),
      T_train: travelTicks(p, d, p.travel.train_speed),
      train: trainCost(p, d),
    });
    const c = controlProbability(p, 'rotterdam', 'muenchen', { kokain: 200 }, 10, p.vehicles.transporter!.hide, 4);
    ex('EX-TRV-02', { n: c.n, police_avg: r(c.policeAvg, 6), hv: r(c.hv, 6), g: r(c.g, 6), p_seg: r(c.pSeg, 6), p_total: r(c.pTotal, 6) });
    const b = bust(p, { kokain: 200 }, c.policeAvg, 4);
    const adr023 = !('fine' in G['EX-TRV-03']!);
    if (adr023) {
      // F-TRV-06 nach ADR-023 (T-120): keine Strafe, Beschlagnahme des mitgeführten Bargelds
      const low = bust(p, { kokain: 200 }, c.policeAvg, 4, 500_000);
      const high = bust(p, { kokain: 200 }, c.policeAvg, 4, 2_000_000);
      ex('EX-TRV-03', {
        cargo_base_value: low.cargoBaseValue,
        bribe_cost: low.bribeCost,
        bribe_chance: r(low.bribeChance),
        bribe_possible_500k: low.bribePossible as unknown as number,
        confiscated_cash_500k: low.confiscatedCash,
        bribe_possible_2m: high.bribePossible as unknown as number,
        cash_after_bribe_2m: high.cashAfterBribeSuccess!,
      });
    } else {
      ex('EX-TRV-03', { cargo_base_value: b.cargoBaseValue, fine: b.fine, bribe_cost: b.bribeCost, bribe_chance: r(b.bribeChance) });
    }
    const buy = buyCost(p, 'rotterdam', 'kokain', { S: targetStock(p, 'rotterdam', 'kokain'), x: 0 }, 200).cost;
    const rev = sellRevenue(p, 'muenchen', 'kokain', { S: targetStock(p, 'muenchen', 'kokain'), x: 0 }, 200).revenue;
    const dd = distance(p, 'rotterdam', 'muenchen');
    const fuel = fuelCost(p, dd, 'transporter', 'rotterdam');
    // verify.py rechnet mit dem auf 6 Stellen gerundeten p_total aus EX-TRV-02
    const pt = r(c.pTotal, 6);
    const evv = (1 - pt) * rev - buy - fuel - pt * (adr023 ? 300_000 : b.fine);
    ex('EX-TRV-04', { fuel, T: travelTicks(p, dd, p.vehicles.transporter!.speed), profit_no_bust: rev - buy - fuel, EV: Math.floor(evv + 0.5) });
  });

  it.skipIf(!('EX-NPC-01' in G))('EX-NPC-01 NPC-Händler (F-NPC-01)', () => {
    const out: Record<string, number> = {};
    for (const k of [0, 1]) {
      const S = npcEquilibrium(p, 'kokain', k);
      const pr = marketPrice(p, 'rotterdam', 'kokain', S.rotterdam!);
      const pm = marketPrice(p, 'muenchen', 'kokain', S.muenchen!);
      out[`S_rot_k${k}`] = r(S.rotterdam!, 1);
      out[`S_mue_k${k}`] = r(S.muenchen!, 1);
      out[`P_rot_k${k}`] = r(pr, 2);
      out[`P_mue_k${k}`] = r(pm, 2);
      out[`ratio_k${k}`] = r(pm / pr);
    }
    const f = npcRouteFlow(p, 'rotterdam', 'muenchen', 'kokain', targetStock(p, 'rotterdam', 'kokain'), targetStock(p, 'muenchen', 'kokain'), 1);
    Object.assign(out, { m_start: r(f.margin), theta: r(f.theta), f_start: r(f.f), q_start: r(f.q) });
    ex('EX-NPC-01', out);
  });

  it.skipIf(!('EX-NPC-04' in G))('EX-NPC-04 Rückbau k (F-NPC-04)', () => {
    const run = handoverRun(p, [...Array(35).fill(true), ...Array(14).fill(false)]);
    ex('EX-NPC-04', { day13: run[12]!, day14: run[13]!, day21: run[20]!, day35: run[34]!, day42: run[41]!, day49: run[48]! });
  });

  it.skipIf(!('EX-ML-05' in G))('EX-ML-05…08 Waschstufen und Kredithai (ADR-023, T-120)', () => {
    const t = tiers(p);
    const u = uniform('demo-server', 1, 'gamble/p1/1', 0);
    const e5 = G['EX-ML-05']!;
    const g0 = washTier(p, 'gambling', Number.MAX_SAFE_INTEGER, 0, 0, u);
    const g5 = washTier(p, 'gambling', Number.MAX_SAFE_INTEGER, 5, 0, u);
    expect(r(u, 6)).toBeCloseTo(e5.U as number, 6);
    expect(r(gamblingRate(p, u), 6)).toBeCloseTo(e5.rate as number, 6);
    expect(dailyCap(p, 'gambling', 0)).toBe(e5.cap_L0);
    expect(dailyCap(p, 'gambling', 5)).toBe(e5.cap_L5);
    expect(g5.accepted).toBe(e5.accepted_L5);
    expect(washTier(p, 'gambling', 150_000, 0, 0, u).credit).toBe(e5.credit);
    expect(g0.accepted).toBe(e5.cap_L0);
    const e6 = G['EX-ML-06']!;
    expect(washTier(p, 'shell', 100_000_000, 10, 0, 0).credit).toBe(e6.shell_1m);
    expect(washTier(p, 'shell', 5_000_000, 10, 0, 0).accepted).toBe(0);
    expect(washTier(p, 'foundation', 500_000_000, 15, 0, 0).credit).toBe(e6.foundation_5m);
    const e7 = G['EX-ML-07']!;
    expect(t.foundation!.papers_probability_per_day).toBe(e7.p_day);
    expect(papersConfiscation(p, 950_000_000)).toBe(e7.confiscated);
    const e8 = G['EX-ML-08']!;
    const k = loanShark(p);
    // Eingaben wie verify.py ex_ml_08 (Schwelle max_assets 200 €, ADR-023-Nachtrag)
    expect(loanSharkEligible(p, 1, 0, 15_000, 0, false)).toBe(e8.eligible_ok);
    expect(loanSharkEligible(p, 2, 0, 15_000, 0, false)).toBe(e8.eligible_2_vehicles);
    expect(loanSharkEligible(p, 1, 1, 15_000, 0, false)).toBe(e8.eligible_weapon);
    if ('eligible_rich' in e8) expect(loanSharkEligible(p, 1, 0, 15_000, 10_000, false)).toBe(e8.eligible_rich);
    expect(k.amount).toBe(e8.amount);
    const outstanding = loanSharkRepayTotal(p);
    const repay = loanSharkRepay(p, 100_000, outstanding);
    expect(repay).toBe(e8.repay);
    if ('to_player' in e8) expect(100_000 - repay).toBe(e8.to_player);
    if ('outstanding' in e8) expect(outstanding - repay).toBe(e8.outstanding);
  });

  it('EX-PRF-01…03 Progression', () => {
    ex('EX-PRF-01', { L_2500: level(p, 2500), L_9999: level(p, 9999), XP_L10: xpForLevel(p, 10), XP_L20: xpForLevel(p, 20) });
    const c = controlProbability(p, 'rotterdam', 'muenchen', { kokain: 200 }, 10, p.vehicles.transporter!.hide, 4);
    const exp = G['EX-PRF-02']!;
    expect(xpHandel(p, 1126303)).toBe(exp.handel);
    expect(xpSchmuggel(p, distance(p, 'rotterdam', 'muenchen'), c.hv)).toBe(exp.schmuggel);
    const e3 = G['EX-PRF-03']!;
    expect(r(spread(p, 10))).toBeCloseTo(e3.spread_L10 as number, 6);
    expect(r(spread(p, 20))).toBeCloseTo(e3.spread_L20 as number, 6);
    expect(r(bonus(p, 'schmuggel_control_reduction', 10))).toBeCloseTo(e3.control_red_L10 as number, 6);
  });

  it('EX-FAIR-01…03 Marktwissen (F-FAIR-01, 02, 04)', () => {
    const G2 = G as unknown as Record<string, Record<string, unknown>>;
    const e1 = G2['EX-FAIR-01']!;
    for (const c of Object.keys(e1)) expect(reputation(p, c), `EX-FAIR-01.${c}`).toEqual(e1[c]);
    const e2 = G2['EX-FAIR-02']!;
    const snaps = ([[100, 36], [107, 36], [108, 36], [20, 36], [100, 6]] as const).map(([t, per]) => trendSnapshotTick(t, per));
    expect(snaps).toEqual(e2.snapshots);
    const pStar = equilibriumPrice(p, 'muenchen', 'kokain');
    expect(r(pStar, 2)).toBeCloseTo(e2.P_star as number, 6);
    const ratio = 14_000 / pStar;
    expect(r(ratio)).toBeCloseTo(e2.r as number, 6);
    expect(trendLabel(p, ratio, 3)).toBe(e2.level3);
    expect(trendLabel(p, ratio, 5)).toBe(e2.level5);
    // EX-FAIR-03 mit Spieltag-Index statt Datum (Tag 0 = 01.03.2027)
    let D = 0;
    let last: number | null = null;
    const log: number[][] = [];
    for (let i = 0; i < 12; i++) [D, last] = knowledgeTradeDay(p, D, last, i, i === 5 ? 5_000 : 20_000);
    log.push([D, knowledgeLevel(p, D)]);
    [D, last] = knowledgeTradeDay(p, D, last, last!, 50_000);
    log.push([D, knowledgeLevel(p, D)]);
    for (const gap of [14, 15, 20]) {
      const e = knowledgeDays(p, D, last, last! + gap);
      log.push([e, knowledgeLevel(p, e)]);
    }
    [D, last] = knowledgeTradeDay(p, D, last, last! + 20, 10_000);
    log.push([D, knowledgeLevel(p, D)]);
    expect(log).toEqual(G2['EX-FAIR-03']!.log);
  });
});
