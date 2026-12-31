/**
 * T-802 (a): Marktwissen ohne Fernsicht (fairInfo, ADR-026/027, fairness.md).
 */
import { describe, expect, it } from 'vitest';
import { stepRepresentatives } from '../src/fairworld.js';
import { loadParams, loadProposals, paramsAvailable } from '../src/params.js';
import { runSeed, type Scenario } from '../src/run.js';
import { World } from '../src/world.js';

const base = { economyExt: false, npc: true, npcIntensity: 1, safetyNet: false, adr023: true, laundering: true, loanShark: true };

describe('Marktwissen (T-802)', () => {
  it('Vertreter der Tendenzstufen: Intervallmitte, außen Grenze ∓ halbe innere Breite', () => {
    const r3 = stepRepresentatives([0.92, 1.08]).map((x) => Math.round(x * 1000) / 1000);
    expect(r3).toEqual([0.84, 1, 1.16]);
    const r5 = stepRepresentatives([0.85, 0.95, 1.05, 1.15]).map((x) => Math.round(x * 1000) / 1000);
    expect(r5).toEqual([0.8, 0.9, 1, 1.1, 1.2]);
  });

  it.skipIf(!paramsAvailable())('vor Ort genau, in der Ferne geschätzt; Erinnerung bei Abfahrt', () => {
    const w = new World(loadParams().data, loadProposals().data, { ...base, seed: 'fair', days: 2, fairInfo: true });
    const pl = w.addPlayer('x', 'B', false, 'berlin');
    // Nur die Märkte laufen lassen: der Spieler bleibt in Berlin (keine Entscheidung ohne Tick-Aktionen)
    w.players.length = 0;
    for (let i = 0; i < 100; i++) w.tick();
    w.players.push(pl);
    expect(w.expectedSell(pl, 'berlin', 'kokain', 5).value).toBe(w.quoteSell(pl, 'berlin', 'kokain', 5));
    const far = w.expectedSell(pl, 'muenchen', 'kokain', 5);
    expect(far.src).toBe('reputation+trend');
    expect(far.value).not.toBe(w.quoteSell(pl, 'muenchen', 'kokain', 5));
    expect(w.depart(pl, 'hamburg', null)).toBe(true);
    expect(pl.fair!.memory.get('berlin/kokain')?.t).toBe(w.t);
  });

  it.skipIf(!paramsAvailable())('fairInfo: Lauf ohne Invariantenverletzung, Kennzahlen vorhanden', () => {
    const sc: Scenario = { id: 'fair', title: 'fair', days: 3, seeds: 1, background: 10, tracked: ['A', 'B', 'E'], options: { ...base, fairInfo: true }, checkpoints: [3] };
    const r = runSeed(loadParams().data, loadProposals().data, sc, 'fair-1');
    expect(r.invariantViolations).toEqual([]);
    expect(Object.keys(r.fair!.fidelity).length).toBeGreaterThan(10);
    expect(r.fair!.dayTurnoverCt.length).toBeGreaterThan(0);
    expect(Object.keys(r.plan).some((k) => k !== 'local/-1')).toBe(true);
    const off = runSeed(loadParams().data, loadProposals().data, { ...sc, options: base }, 'fair-1');
    expect(off.stateHash).not.toBe(r.stateHash);
    expect(off.fair).toBeUndefined();
  });

  it.skipIf(!paramsAvailable())('Hebel: Startwissen, Hinweis, Einsteigertarif', () => {
    const p = loadParams().data;
    const w = new World(p, loadProposals().data, { ...base, seed: 'lev', days: 1, fairInfo: true, fairStartKnowledge: true, fairHint: true, trainBeginnerFactor: 0.5 });
    const pl = w.addPlayer('x', 'A', false, 'berlin');
    expect(w.fair!.level(pl.fair!, 'berlin', 0)).toBe(1);
    const near = w.nearest('berlin', 3);
    expect(near).toHaveLength(3);
    for (const c of ['berlin', ...near]) expect(pl.fair!.memory.has(`${c}/gras`)).toBe(true);
    expect(pl.fair!.memory.size).toBeGreaterThan(4 * 5);
    expect(pl.fair!.hint?.from).toBe('berlin');
    const plain = new World(p, loadProposals().data, { ...base, seed: 'lev', days: 1 });
    const q = plain.addPlayer('y', 'A', false, 'berlin');
    expect(w.travelCost(pl, 'berlin', 'hamburg').cost).toBe(Math.ceil(plain.travelCost(q, 'berlin', 'hamburg').cost * 0.5));
  });
  it.skipIf(!paramsAvailable())('Bot-Wiederanlauf: LKW ohne Kapital wird verkauft, Prognosefaktor erholt sich im Leerlauf', async () => {
    const { decide } = await import('../src/bots/decide.js');
    const mk = (botRestart: boolean) => {
      const w = new World(loadParams().data, loadProposals().data, { ...base, seed: 'restart', days: 2, fairInfo: true, botRestart });
      const pl = w.addPlayer('x', 'E', false, 'berlin');
      w.players.length = 0;
      pl.vehicles.push('lkw'); pl.active = 'lkw'; pl.cash = 30_000; pl.bank = 0;
      decide(w, pl);
      return pl;
    };
    expect(mk(false).active).toBe('lkw');
    const r = mk(true);
    expect(r.active).toBeNull();
    expect(r.cash).toBeGreaterThan(30_000);
    // Leerlauf mit viel Geld, aber Prognosefaktor so tief, dass nichts lohnt
    const w = new World(loadParams().data, loadProposals().data, { ...base, seed: 'restart', days: 2, fairInfo: true, botRestart: true });
    const pl = w.addPlayer('y', 'E', false, 'berlin');
    w.players.length = 0;
    pl.forecastBias = 0.01;
    decide(w, pl);
    expect(pl.forecastBias).toBeCloseTo(0.01 + 0.99 * 0.02, 6);
  });
  it.skipIf(!paramsAvailable())('F-TRV-07 Schwarzfahren: kein Ticket, Erwischen verschiebt nur die Ankunft', () => {
    const P = loadParams().data;
    const mk = (o: Record<string, number>) => {
      const w = new World(P, loadProposals().data, { ...base, seed: 'fare', days: 2, ...o });
      const pl = w.addPlayer('x', 'B', false, 'berlin');
      w.players.length = 0;
      return { w, pl };
    };
    const ref = mk({});
    const cash0 = ref.pl.cash + ref.pl.bank;
    expect(ref.w.depart(ref.pl, 'hamburg', null)).toBe(true);
    const T = ref.pl.trip!.arriveTick - ref.pl.trip!.departTick;
    expect(ref.pl.cash + ref.pl.bank).toBeLessThan(cash0);
    // q = 0: schwarz, nie erwischt, keine Kosten
    const a = mk({ fareDodgeQ: 0, fareDodgeDelay: 18 });
    const c0 = a.pl.cash + a.pl.bank;
    expect(a.w.travelCost(a.pl, 'berlin', 'hamburg').cost).toBe(0);
    expect(a.w.depart(a.pl, 'hamburg', null)).toBe(true);
    expect(a.pl.cash + a.pl.bank).toBe(c0);
    expect(a.pl.trip!.arriveTick - a.pl.trip!.departTick).toBe(T);
    expect(a.w.fareCaught).toBe(0);
    // q = 1: im ersten Segment erwischt, Ankunft + D, sonst nichts
    const b = mk({ fareDodgeQ: 1, fareDodgeDelay: 18 });
    const c1 = b.pl.cash + b.pl.bank;
    expect(b.w.depart(b.pl, 'hamburg', null)).toBe(true);
    expect(b.pl.trip!.fareCaughtSegment).toBe(1);
    expect(b.pl.trip!.arriveTick - b.pl.trip!.departTick).toBe(T + 18);
    expect(b.pl.cash + b.pl.bank).toBe(c1);
    expect(b.w.fareCaught).toBe(1);
    // ab Schmuggel-Level fareDodgeLevel: voller Preis (Level 0 ≥ 0)
    const c = mk({ fareDodgeQ: 1, fareDodgeDelay: 18, fareDodgeLevel: 0 });
    expect(c.w.travelCost(c.pl, 'berlin', 'hamburg').cost).toBeGreaterThan(0);
  });
});
