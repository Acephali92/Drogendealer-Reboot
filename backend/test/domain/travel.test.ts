import { describe, expect, it } from 'vitest';
import {
  cargoHeat,
  controlProbability,
  controlTick,
  distanceKm,
  firstControlSegment,
  fuelCost,
  heatDecay,
  policePressure,
  trainCost,
  travelTicks,
  tripCost,
  tripEntity,
  uniform,
  xpGain,
} from '../../src/domain/index.js';
import { parseGameParameters } from '../../src/config/parameters.js';
import { close, formulas, golden, PARAMETERS_TOML } from './golden.js';

const p = parseGameParameters(PARAMETERS_TOML);

const ex = (id: string) => golden.examples[id] as Record<string, number>;
const T = formulas.travel;

describe('travel examples (EX-TRV-01/02, verify.py)', () => {
  it('EX-TRV-01: time and cost by small car and by train', () => {
    const e = ex('EX-TRV-01');
    const d = distanceKm(p, 'berlin', 'hamburg')!;
    expect(travelTicks(p, d, p.vehicles.kleinwagen!.speed)).toBe(e.T_car);
    expect(fuelCost(p, d, 'kleinwagen', 'berlin')).toBe(BigInt(e.fuel!));
    expect(travelTicks(p, d, p.travel.train_speed)).toBe(e.T_train);
    expect(trainCost(p, d)).toBe(BigInt(e.train!));
    expect(tripCost(p, d, null, 'berlin')).toEqual({ ticks: e.T_train, cost: BigInt(e.train!) });
  });

  it('EX-TRV-02: control probability of a large cargo over 9 segments', () => {
    const e = ex('EX-TRV-02');
    const c = controlProbability(
      p,
      'rotterdam',
      'muenchen',
      { kokain: 200 },
      10,
      p.vehicles.transporter!.hide,
      4,
    );
    expect(c.n).toBe(e.n);
    expect(c.policeAvg).toBeCloseTo(e.police_avg!, 6);
    expect(c.hv).toBeCloseTo(e.hv!, 6);
    expect(c.g).toBeCloseTo(e.g!, 6);
    expect(c.pSeg).toBeCloseTo(e.p_seg!, 6);
    expect(c.pTotal).toBeCloseTo(e.p_total!, 6);
  });
});

describe('travel formulas against verify.py (F-TRV-01…05)', () => {
  it(`time and cost for all ${T.routes.length} road connections, by train and every vehicle`, () => {
    for (const r of T.routes) {
      expect(distanceKm(p, r.a, r.b)).toBe(r.d);
      expect(distanceKm(p, r.b, r.a)).toBe(r.d);
      expect(tripCost(p, r.d, null, r.a)).toEqual({ ticks: r.train.ticks, cost: BigInt(r.train.cost) });
      for (const [veh, v] of Object.entries(r.vehicles)) {
        expect(tripCost(p, r.d, veh, r.a)).toEqual({ ticks: v.ticks, cost: BigInt(v.fuel_a) });
        expect(fuelCost(p, r.d, veh, r.b)).toBe(BigInt(v.fuel_b));
      }
    }
  });

  it('cargo heat, police pressure and Schmuggel XP', () => {
    for (const c of T.cargo_heat) {
      const r = cargoHeat(p, c.cargo);
      expect(close(r.hv, c.hv) || r.hv === c.hv).toBe(true);
      expect(close(r.g, c.g)).toBe(true);
    }
    for (const c of T.police_pressure)
      expect(close(policePressure(c.police, c.H), c.value) || c.value === 0).toBe(true);
    for (const c of T.xp_schmuggel) expect(xpGain(p, { field: 'schmuggel', km: c.km, hv: c.hv })).toBe(c.xp);
  });

  it(`control probability for ${T.control.length} combinations of route, cargo, heat, hide and level`, () => {
    for (const c of T.control) {
      const r = controlProbability(p, c.a, c.b, c.cargo, c.H, c.hide, c.L);
      expect(r.n).toBe(c.n);
      expect(close(r.policeAvg, c.police_avg)).toBe(true);
      expect(close(r.pSeg, c.p_seg)).toBe(true);
      expect(close(r.pTotal, c.p_total)).toBe(true);
    }
  });

  it('no route within a city or to an unknown place', () => {
    expect(distanceKm(p, 'berlin', 'berlin')).toBeNull();
    expect(distanceKm(p, 'berlin', 'atlantis')).toBeNull();
    expect(() => controlProbability(p, 'berlin', 'atlantis', {}, 0, 0, 0)).toThrow(RangeError);
  });
});

describe('control plan (F-TRV-04, at most one control per trip)', () => {
  it('returns the first segment whose draw is below p_seg, with that draw', () => {
    const seed = 'plan-test';
    for (const pSeg of [0, 0.05, 0.3, 0.5]) {
      for (let i = 0; i < 50; i++) {
        const id = `trip-${i}`;
        const plan = firstControlSegment(seed, 7, id, 9, pSeg);
        const rolls = Array.from({ length: 9 }, (_, k) => uniform(seed, 7, tripEntity(id), k + 1));
        const first = rolls.findIndex((u) => u < pSeg);
        if (first < 0) expect(plan).toBeNull();
        else expect(plan).toEqual({ segment: first + 1, roll: rolls[first] });
      }
    }
  });

  it('places the control at t_dep + ⌈T · j / n⌉, the last segment at arrival', () => {
    expect(controlTick(100, 58, 1, 9)).toBe(107);
    expect(controlTick(100, 58, 9, 9)).toBe(158);
    expect(controlTick(0, 2, 1, 1)).toBe(2);
    for (let j = 1; j <= 9; j++) expect(controlTick(10, 58, j, 9)).toBeLessThanOrEqual(68);
  });
});

describe('heat decay (F-CTY-01, T-133)', () => {
  it('EX-CTY-02: half a day of decay in München and Amsterdam', () => {
    const e = ex('EX-CTY-02');
    expect(Math.round(heatDecay(p, 50, 'muenchen', 144) * 100) / 100).toBe(e.H_muenchen);
    expect(Math.round(heatDecay(p, 50, 'amsterdam', 144) * 100) / 100).toBe(e.H_amsterdam);
  });

  it('every city, heat and number of ticks matches verify.py (pow: relative 1e-12, BACKEND_TESTING §5)', () => {
    expect(T.heat_decay.length).toBe(Object.keys(p.city).length * 8);
    for (const r of T.heat_decay) {
      expect(close(heatDecay(p, r.H, r.city, r.ticks), r.value), `${r.city} ${r.H} ${r.ticks}`).toBe(true);
    }
  });

  it('a police override replaces π; π itself as override changes nothing', () => {
    for (const cid of Object.keys(p.city)) {
      expect(heatDecay(p, 70, cid, 144, p.city[cid]!.police)).toBe(heatDecay(p, 70, cid, 144));
    }
    expect(heatDecay(p, 70, 'berlin', 144, 1)).toBeGreaterThan(heatDecay(p, 70, 'berlin', 144));
    expect(() => heatDecay(p, 70, 'atlantis', 1)).toThrow(RangeError);
  });
});
