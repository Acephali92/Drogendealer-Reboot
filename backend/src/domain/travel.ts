/**
 * Travel rules (docs/game-design/travel.md, F-TRV-01…05, with F-CTY-02 and F-PRF-03), T-202.
 * Pure functions, ported 1:1 from docs/game-design/tools/verify.py. Costs are bigint cents rounded up
 * (the player pays, ADR-019). F-TRV-06 (consequences of a control) is `bust` in laundering.ts.
 */
import { loc } from './economy.js';
import { ceilCt, ROUNDING_EPS } from './money.js';
import type { GameParameters } from './parameters/schema.js';
import { uniform } from './rng.js';
import { bonus } from './trade.js';

const own = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/** Ticks per real-time hour (6 at 10-minute ticks). */
export const ticksPerHour = (p: GameParameters): number => 60 / p.meta.tick_minutes;

/** Road distance in km between two Earth cities (`distances."a-b"`, alphabetically sorted), or null. */
export function distanceKm(p: GameParameters, a: string, b: string): number | null {
  if (a === b) return null;
  const key = [a, b].sort().join('-');
  return own(p.distances, key) ? (p.distances[key] as number) : null;
}

/** F-TRV-01: T = ⌈d / v · ticks per hour⌉. */
export function travelTicks(p: GameParameters, d: number, speed: number): number {
  return Math.ceil((d / speed) * ticksPerHour(p) - ROUNDING_EPS);
}

function vehicleOf(p: GameParameters, vehicle: string) {
  if (!own(p.vehicles, vehicle)) throw new RangeError(`unknown vehicle: ${vehicle}`);
  return p.vehicles[vehicle] as GameParameters['vehicles'][string];
}

function cityOf(p: GameParameters, city: string) {
  if (!own(p.city, city)) throw new RangeError(`unknown city: ${city}`);
  return p.city[city] as GameParameters['city'][string];
}

/** F-TRV-02: fuel = ⌈d · consumption / 100 · fuel price of the start city⌉, paid at departure. */
export function fuelCost(p: GameParameters, d: number, vehicle: string, start: string): bigint {
  return ceilCt(((d * vehicleOf(p, vehicle).consumption) / 100) * Number(cityOf(p, start).fuel_price));
}

/** F-TRV-03: train ticket = ⌈d · price per km⌉ (only the backpack travels along). */
export function trainCost(p: GameParameters, d: number): bigint {
  return ceilCt(d * Number(p.travel.train_price_per_km));
}

/** Speed in km/h of a trip: train or the vehicle. */
export function travelSpeed(p: GameParameters, vehicle: string | null): number {
  return vehicle === null ? p.travel.train_speed : vehicleOf(p, vehicle).speed;
}

/** Ticks and cost of a trip from `start` over `d` km by train (vehicle = null) or vehicle. */
export function tripCost(p: GameParameters, d: number, vehicle: string | null, start: string) {
  return {
    ticks: travelTicks(p, d, travelSpeed(p, vehicle)),
    cost: vehicle === null ? trainCost(p, d) : fuelCost(p, d, vehicle, start),
  };
}

/** Carried goods: good key → quantity. */
export type TripCargo = Readonly<Record<string, number>>;

/** F-TRV-05: hv = Σ q · P_base · h / 100 000;  g = 1 + hv / (hv + hv_½). */
export function cargoHeat(p: GameParameters, cargo: TripCargo): { hv: number; g: number } {
  let sum = 0;
  for (const [good, q] of Object.entries(cargo)) {
    if (!own(p.goods, good)) throw new RangeError(`unknown good: ${good}`);
    const g = p.goods[good] as GameParameters['goods'][string];
    sum += q * Number(g.base_price) * g.heat;
  }
  const hv = sum / 100_000;
  return { hv, g: 1 + hv / (hv + p.travel.cargo_heat_half) };
}

/**
 * F-CTY-01: heat decay H_{t+n} = H_t · (1 − δ_0 · (1 − d · π))^n (verify.py heat_decay). `police` overrides π
 * of the city, e.g. with π_eff of a calendar event (F-CTY-04); same signature as the simulation.
 */
export function heatDecay(p: GameParameters, H: number, cid: string, ticks: number, police?: number): number {
  const pi = police ?? loc(p, cid).c.police;
  const delta = p.heat.decay_base * (1 - p.heat.police_decay_damping * pi);
  return H * (1 - delta) ** ticks;
}

/**
 * F-CTY-01 with a police strength that changes from day to day (π_eff, F-CTY-04, T-133): heat known after
 * tick `fromTick`, decayed over the ticks fromTick + 1 … toTick. Tick k decays with `policeOn(cid, k)`;
 * `policeOn` is asked once per day, with the day's first tick in the interval. `nextDayStart(k)` is the
 * first tick of the day after the day of tick k (the backend: Europe/Berlin incl. daylight saving time,
 * calendar.ts heatAt; the simulation: fixed 144 ticks per day).
 *
 * Consecutive days with the same police strength are decayed in one step, so a constant π gives exactly
 * heatDecay(p, H, cid, toTick − fromTick) (bit-equal; (1 − δ)^a · (1 − δ)^b is not in float). Days with
 * different strengths are multiplied in chronological order.
 */
export function heatDecaySegments(
  p: GameParameters,
  H: number,
  cid: string,
  fromTick: number,
  toTick: number,
  nextDayStart: (tick: number) => number,
  policeOn: (cid: string, tick: number) => number,
): number {
  if (!Number.isSafeInteger(fromTick) || !Number.isSafeInteger(toTick) || toTick < fromTick) {
    throw new RangeError(`invalid tick interval (${fromTick}, ${toTick}]`);
  }
  let h = H;
  let police: number | null = null;
  let ticks = 0;
  for (let k = fromTick + 1; k <= toTick && h !== 0;) {
    const next = nextDayStart(k);
    if (!Number.isSafeInteger(next) || next <= k) throw new RangeError(`nextDayStart(${k}) = ${next}`);
    const end = Math.min(toTick, next - 1);
    const pi = policeOn(cid, k);
    if (police !== null && pi !== police) {
      h = heatDecay(p, h, cid, ticks, police);
      ticks = 0;
    }
    police = pi;
    ticks += end - k + 1;
    k = end + 1;
  }
  return police === null || h === 0 ? h : heatDecay(p, h, cid, ticks, police);
}

/** F-CTY-02: police pressure Π = police · (1 + H / 100). */
export function policePressure(police: number, H: number): number {
  return police * (1 + H / 100);
}

export interface ControlProbability {
  /** Number of control segments n = ⌈d / d_seg⌉. */
  readonly n: number;
  /** Mean police strength of start and destination. */
  readonly policeAvg: number;
  readonly hv: number;
  readonly g: number;
  /** Control probability per segment. */
  readonly pSeg: number;
  /** Probability of at least one control on the trip: 1 − (1 − p_seg)^n. */
  readonly pTotal: number;
}

/**
 * F-TRV-04: p_seg = min(p_max, c_0 · Π(π̄, H_start) · g(hv) · (1 − hide) · (1 − Bonus_Schmuggel)).
 * `H` is the player's heat in the start city, `hide` the hiding bonus of the vehicle (0 by train).
 * `policeOf` gives the police strength per city; default is π from the parameters. The backend
 * passes π_eff of the departure tick (F-CTY-04, calendar.ts policeEff); same signature as the
 * simulation's wrapper.
 */
export function controlProbability(
  p: GameParameters,
  a: string,
  b: string,
  cargo: TripCargo,
  H: number,
  hide: number,
  lSchmuggel: number,
  policeOf?: (cid: string) => number,
): ControlProbability {
  const d = distanceKm(p, a, b);
  if (d === null) throw new RangeError(`no route ${a}-${b}`);
  const t = p.travel;
  const n = Math.ceil(d / t.segment_km - ROUNDING_EPS);
  const pa = cityOf(p, a).police;
  const pb = cityOf(p, b).police;
  const policeAvg = policeOf ? (policeOf(a) + policeOf(b)) / 2 : (pa + pb) / 2;
  const { hv, g } = cargoHeat(p, cargo);
  const pSeg = Math.min(
    t.control_segment_max,
    t.control_base *
      policePressure(policeAvg, H) *
      g *
      (1 - hide) *
      (1 - bonus(p, 'schmuggel_control_reduction', lSchmuggel)),
  );
  return { n, policeAvg, hv, g, pSeg, pTotal: 1 - (1 - pSeg) ** n };
}

/** RNG entity of the segment draws of a trip (F-TRV-04). */
export const tripEntity = (tripId: string): string => `trip/${tripId}`;
/** RNG entity of the bribe draw of a trip (F-TRV-06). */
export const bribeEntity = (tripId: string): string => `bribe/${tripId}`;

/**
 * F-TRV-04 control plan, fixed at departure: segment j = 1…n is hit if U(seed, t_dep, trip/<id>, j) < p_seg.
 * Only the first hit leads to a control (PO decision 2026-12-10: at most one control per trip).
 * Returns that segment with its draw, or null.
 */
export function firstControlSegment(
  seed: string,
  departTick: number,
  tripId: string,
  n: number,
  pSeg: number,
): { segment: number; roll: number } | null {
  for (let j = 1; j <= n; j++) {
    const roll = uniform(seed, departTick, tripEntity(tripId), j);
    if (roll < pSeg) return { segment: j, roll };
  }
  return null;
}

/** F-TRV-04: the control of segment j takes place at t_dep + ⌈T · j / n⌉. */
export function controlTick(departTick: number, T: number, j: number, n: number): number {
  return departTick + Math.ceil((T * j) / n - ROUNDING_EPS);
}
