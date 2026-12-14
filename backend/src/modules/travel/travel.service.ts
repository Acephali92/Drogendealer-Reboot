/**
 * Travel (docs/game-design/travel.md F-TRV-01…06, T-202, TD-026).
 *
 * - Departure (POST /travel): pays ticket or fuel (black money first, then bank), fixes the control plan
 *   F-TRV-04 with the draws U(seed, t_dep, trip/<id>, j) and puts the player on the road (TRAVELING).
 * - A planned control is open from controlTick on. The player decides (POST /travel/control) within
 *   travel.control_decision_timeout_ticks; afterwards it counts as cooperating (TIMED_OUT).
 * - Arrival at arriveTick, but never before an open control is decided (PO 2026-12-10).
 * - Resolution happens in the tick job (step 3, game design README §4) and lazily before every request
 *   of the player. Both compute with the DUE tick (deadline of the control, arrival tick), so the result
 *   does not depend on which of the two runs first.
 *
 * PO decisions 2026-12-10: at most one control per trip; arrival waits for an open control; ticket and
 * fuel are paid black money first, then bank; train or vehicle freely selectable.
 */
import { randomUUID } from 'node:crypto';
import type { ControlOutcome, Prisma, PrismaClient, TravelMode } from '@prisma/client';
import {
  calendarEffects,
  policeEff,
  tickDate,
  bribeEntity,
  bust,
  carryCapacity,
  controlProbability,
  controlTick as controlTickOf,
  distanceKm,
  firstControlSegment,
  level,
  tickStartMs,
  tripCost,
  tripEntity,
  uniform,
  xpGain,
  type GameParameters,
  type TripCargo,
} from '../../domain/index.js';
import { AppError } from '../../lib/errors.js';
import { exactFloat } from '../../lib/float.js';
import { serialize } from '../../lib/serialize.js';
import { citySummaryView, vehicleTypeView } from '../catalog/catalog.js';
import { setJournalContext } from '../journal/context.js';
import { recordGameEvent, resolvePoliceControl } from '../laundering/control.service.js';
import { addProfessionXp, professionXp } from '../laundering/professions.service.js';
import { payCashFirst } from '../money/ledger.js';
import { missingControlNotices, noticeArrival, noticeControl } from './travel-notices.js';
import { effectiveQuantity, playerLots } from '../trade/lots.js';
import { currentTick, type WorldRuntime } from '../world/world-clock.js';

type Db = Prisma.TransactionClient | PrismaClient;

export type ControlDecision = 'BRIBE' | 'COOPERATE';

const CONFISCATING: readonly ControlOutcome[] = ['BRIBE_FAILED', 'COOPERATED', 'TIMED_OUT'];

/** Effective carried cargo (lazy spoilage, F-TRD-04) per good and its volume. */
async function carried(db: Db, params: GameParameters, playerId: string, tick: number) {
  const cargo: Record<string, number> = {};
  let volume = 0;
  for (const lot of await playerLots(db, playerId)) {
    const q = effectiveQuantity(params, lot, tick);
    if (q <= 0) continue;
    cargo[lot.slug] = (cargo[lot.slug] ?? 0) + q;
    volume += q * params.goods[lot.slug]!.volume;
  }
  return { cargo: cargo as TripCargo, volume };
}

async function heatIn(db: Db, playerId: string, cityId: string): Promise<number> {
  // Raw read: Prisma 6 rounds floats on model reads (TD-023).
  const [row] = await db.$queryRaw<{ heat: number }[]>`
    SELECT "heat" FROM "PlayerCityHeat" WHERE "playerId" = ${playerId} AND "cityId" = ${cityId}`;
  return row?.heat ?? 0;
}

async function activeVehicle(db: Db, playerId: string) {
  return db.vehicle.findFirst({
    where: { playerId, isActive: true },
    select: { id: true, vehicleType: { select: { slug: true } } },
  });
}

interface TripPlanInput {
  readonly from: string;
  readonly to: string;
  readonly mode: TravelMode;
  readonly vehicle: string | null;
  readonly cargo: TripCargo;
  readonly volume: number;
  readonly startHeat: number;
  readonly lSchmuggel: number;
  /** π_eff per city at the departure tick (F-CTY-04). */
  readonly police: (cid: string) => number;
}

/** π_eff of every city on the date of `tick` (F-CTY-04: calendar events raise police presence). */
function policeAt(params: GameParameters, world: WorldRuntime, tick: number): (cid: string) => number {
  const effects = calendarEffects(params, tickDate(world.clock, tick));
  return (cid) => policeEff(params, cid, effects);
}

/** Everything about a trip that follows from the rules, without randomness. */
function tripTerms(params: GameParameters, i: TripPlanInput) {
  const d = distanceKm(params, i.from, i.to);
  if (d === null) throw new AppError(404, 'NO_ROUTE', 'There is no road connection to this city');
  const vehicle = i.mode === 'VEHICLE' ? i.vehicle : null;
  const { ticks, cost } = tripCost(params, d, vehicle, i.from);
  const hide = vehicle === null ? 0 : params.vehicles[vehicle]!.hide;
  const control = controlProbability(
    params,
    i.from,
    i.to,
    i.cargo,
    i.startHeat,
    hide,
    i.lSchmuggel,
    i.police,
  );
  const capacity = carryCapacity(params, vehicle);
  return { d, ticks, cost, hide, control, capacity, fits: i.volume <= capacity };
}

async function playerForTravel(db: Db, playerId: string) {
  const player = await db.player.findUniqueOrThrow({
    where: { id: playerId },
    select: { status: true, cash: true, bank: true, currentCity: { select: { id: true, slug: true } } },
  });
  return player;
}

/** GET /travel/quote?to=<slug>: time, cost, cargo space and control risk by train and by vehicle. */
export async function quoteTravel(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
  toSlug: string,
) {
  const to = await prisma.city.findUnique({ where: { slug: toSlug }, select: { id: true, slug: true } });
  if (!to) throw new AppError(404, 'CITY_NOT_FOUND', 'City does not exist');
  const player = await playerForTravel(prisma, playerId);
  if (!player.currentCity) throw new AppError(409, 'NOT_IN_CITY', 'You are not in a city');
  const tick = await currentTick(prisma);
  const [{ cargo, volume }, vehicle, startHeat, xp] = await Promise.all([
    carried(prisma, params, playerId, tick),
    activeVehicle(prisma, playerId),
    heatIn(prisma, playerId, player.currentCity.id),
    professionXp(prisma, playerId, 'schmuggel'),
  ]);
  const base = {
    from: player.currentCity.slug,
    to: to.slug,
    cargo,
    volume,
    startHeat,
    lSchmuggel: level(params, xp),
    police: policeAt(params, world, tick),
  };
  const modes: TravelMode[] = vehicle ? ['TRAIN', 'VEHICLE'] : ['TRAIN'];
  const options = modes.map((mode) => {
    const t = tripTerms(params, { ...base, mode, vehicle: vehicle?.vehicleType.slug ?? null });
    return {
      mode,
      vehicle: mode === 'VEHICLE' ? vehicle!.vehicleType.slug : null,
      ticks: t.ticks,
      durationSeconds: t.ticks * params.meta.tick_minutes * 60,
      cost: t.cost,
      affordable: t.cost <= player.cash + player.bank,
      capacity: t.capacity,
      used: volume,
      fits: t.fits,
      control: { segments: t.control.n, perSegment: t.control.pSeg, trip: t.control.pTotal },
    };
  });
  return {
    from: citySummaryView(params, player.currentCity),
    to: citySummaryView(params, to),
    distanceKm: distanceKm(params, base.from, base.to),
    nextTickAt: new Date(tickStartMs(world.clock, tick + 1)),
    options,
  };
}

/** POST /travel (inside the caller's transaction, runCommand). */
export async function depart(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
  /** `id` only for tests: a known trip id makes the control plan reproducible. */
  o: { toSlug: string; mode: TravelMode; id?: string },
) {
  await tx.$queryRaw`SELECT 1 FROM "Player" WHERE "id" = ${playerId} FOR UPDATE`;
  const player = await playerForTravel(tx, playerId);
  if (player.status !== 'IDLE') throw new AppError(409, 'PLAYER_BUSY', 'You are already on the road or busy');
  if (!player.currentCity) throw new AppError(409, 'NOT_IN_CITY', 'You are not in a city');
  const to = await tx.city.findUnique({ where: { slug: o.toSlug }, select: { id: true, slug: true } });
  if (!to) throw new AppError(404, 'CITY_NOT_FOUND', 'City does not exist');
  const vehicle = o.mode === 'VEHICLE' ? await activeVehicle(tx, playerId) : null;
  if (o.mode === 'VEHICLE' && !vehicle)
    throw new AppError(409, 'NO_ACTIVE_VEHICLE', 'You have no active vehicle; take the train');

  const tick = await currentTick(tx);
  const [{ cargo, volume }, startHeat, xp] = await Promise.all([
    carried(tx, params, playerId, tick),
    heatIn(tx, playerId, player.currentCity.id),
    professionXp(tx, playerId, 'schmuggel'),
  ]);
  const lSchmuggel = level(params, xp);
  const t = tripTerms(params, {
    from: player.currentCity.slug,
    to: to.slug,
    mode: o.mode,
    vehicle: vehicle?.vehicleType.slug ?? null,
    cargo,
    volume,
    startHeat,
    lSchmuggel,
    police: policeAt(params, world, tick),
  });
  if (!t.fits)
    throw new AppError(422, 'CARGO_TOO_LARGE', 'Your cargo does not fit', {
      capacity: t.capacity,
      used: volume,
    });
  if (t.cost > player.cash + player.bank) throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Not enough money');

  const id = o.id ?? randomUUID();
  // Without (illegal) cargo a control has no consequence (F-TRV-05): no control is planned then.
  const plan =
    Object.keys(cargo).length > 0
      ? firstControlSegment(world.seed, tick, id, t.control.n, t.control.pSeg)
      : null;
  const arriveTick = tick + t.ticks;
  const controlTick = plan ? controlTickOf(tick, t.ticks, plan.segment, t.control.n) : null;

  await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId } });
  // Raw insert so that the floats of the plan are stored bit-exactly (TD-023).
  await tx.$executeRaw`
    INSERT INTO "Travel" ("id", "playerId", "vehicleId", "fromCityId", "toCityId", "mode", "distanceKm",
      "cost", "departTick", "arriveTick", "segments", "pSeg", "policeAvg", "startHeat", "cargoHeat", "hide",
      "lSchmuggel", "controlSegment", "controlTick", "arrivesAt")
    VALUES (${id}, ${playerId}, ${vehicle?.id ?? null}, ${player.currentCity.id}, ${to.id},
      ${o.mode}::"TravelMode", ${t.d}, ${t.cost}, ${tick}, ${arriveTick}, ${t.control.n},
      ${exactFloat(t.control.pSeg)}, ${exactFloat(t.control.policeAvg)}, ${exactFloat(startHeat)},
      ${exactFloat(t.control.hv)}, ${exactFloat(t.hide)}, ${lSchmuggel}, ${plan?.segment ?? null},
      ${controlTick}, ${new Date(tickStartMs(world.clock, arriveTick))})`;
  await payCashFirst(tx, {
    playerId,
    cash: player.cash,
    total: t.cost,
    reason: o.mode === 'TRAIN' ? 'TRAVEL_TICKET' : 'TRAVEL_FUEL',
    refId: id,
  });
  await tx.player.update({ where: { id: playerId }, data: { status: 'TRAVELING', currentCityId: null } });
  return travelView(tx, params, world, id);
}

type TravelRow = NonNullable<Awaited<ReturnType<typeof loadTravel>>>;

function loadTravel(db: Db, id: string) {
  return db.travel.findUnique({
    where: { id },
    select: {
      id: true,
      playerId: true,
      status: true,
      mode: true,
      distanceKm: true,
      cost: true,
      departTick: true,
      arriveTick: true,
      segments: true,
      controlSegment: true,
      controlTick: true,
      controlOutcome: true,
      controlResolvedTick: true,
      controlEventId: true,
      arrivedTick: true,
      lSchmuggel: true,
      departedAt: true,
      fromCity: { select: { id: true, slug: true } },
      toCity: { select: { id: true, slug: true } },
      vehicle: { select: { id: true, vehicleType: { select: { id: true, slug: true } } } },
    },
  });
}

/** Floats of a trip, read bit-exactly (TD-023). */
async function travelFloats(db: Db, id: string) {
  const [row] = await db.$queryRaw<{ pSeg: number; policeAvg: number; cargoHeat: number }[]>`
    SELECT "pSeg", "policeAvg", "cargoHeat" FROM "Travel" WHERE "id" = ${id}`;
  return row!;
}

const deadlineOf = (params: GameParameters, controlTick: number) =>
  controlTick + params.travel.control_decision_timeout_ticks;

/** An open control: planned, reached and not yet decided. */
const isOpenControl = (t: TravelRow, tick: number) =>
  t.controlTick !== null && t.controlOutcome === null && tick >= t.controlTick;

/** Resolves the control of a trip (journal context must be set by the caller). */
async function resolveControl(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  t: TravelRow,
  decision: ControlDecision,
  resolvedTick: number,
  timedOut: boolean,
) {
  const segment = t.controlSegment!;
  const f = await travelFloats(tx, t.id);
  const roll = uniform(world.seed, t.departTick, tripEntity(t.id), segment);
  const detail = { travelId: t.id, segment, controlTick: t.controlTick!, timedOut };
  if (Object.keys((await carried(tx, params, t.playerId, t.controlTick!)).cargo).length === 0) {
    // All cargo spoiled by the control tick t_K (travel.md F-TRV-06, not the decision tick): nothing is
    // found, so the control has no consequence and carried cash stays untouched.
    const event = await recordGameEvent(tx, {
      type: 'POLICE_CONTROL',
      playerId: t.playerId,
      cityId: t.toCity.id,
      probability: f.pSeg,
      roll,
      detail: { ...detail, decision: null, nothingFound: true },
    });
    await tx.travel.update({
      where: { id: t.id },
      data: { controlOutcome: 'NOTHING_FOUND', controlResolvedTick: resolvedTick, controlEventId: event.id },
    });
    return { outcome: 'NOTHING_FOUND' as ControlOutcome, bribePaid: 0n, confiscated: null };
  }
  const r = await resolvePoliceControl(tx, params, {
    playerId: t.playerId,
    cityId: t.toCity.id,
    probability: f.pSeg,
    roll,
    policeAvg: f.policeAvg,
    lSchmuggel: t.lSchmuggel,
    decision,
    bribeRoll:
      decision === 'BRIBE' ? uniform(world.seed, t.controlTick!, bribeEntity(t.id), segment) : undefined,
    detail,
  });
  if (!r.controlled) throw new Error(`control plan of ${t.id} does not match its draw`);
  const outcome: ControlOutcome = timedOut
    ? 'TIMED_OUT'
    : decision === 'COOPERATE'
      ? 'COOPERATED'
      : r.confiscated === null
        ? 'BRIBED'
        : 'BRIBE_FAILED';
  await tx.travel.update({
    where: { id: t.id },
    data: { controlOutcome: outcome, controlResolvedTick: resolvedTick, controlEventId: r.eventId },
  });
  return { outcome, bribePaid: r.bribePaid, confiscated: r.confiscated };
}

/** Arrival at `tick` (journal context must be set): destination city, Schmuggel XP (F-PRF-02). */
async function arrive(tx: Prisma.TransactionClient, params: GameParameters, t: TravelRow, tick: number) {
  const f = await travelFloats(tx, t.id);
  const confiscated = t.controlOutcome !== null && CONFISCATING.includes(t.controlOutcome);
  // XP only for arriving with (illegal) cargo, not after a confiscation (professions.md §4).
  if (f.cargoHeat > 0 && !confiscated) {
    const xp = xpGain(params, { field: 'schmuggel', km: t.distanceKm, hv: f.cargoHeat });
    if (xp > 0) await addProfessionXp(tx, t.playerId, 'schmuggel', xp);
  }
  await tx.travel.update({ where: { id: t.id }, data: { status: 'ARRIVED', arrivedTick: tick } });
  await tx.player.update({
    where: { id: t.playerId },
    data: { status: 'IDLE', currentCityId: t.toCity.id },
  });
}

/**
 * Resolves everything of one trip that is due up to `uptoTick` (idempotent): a control whose decision
 * window has passed (TIMED_OUT at its deadline), then the arrival at max(arriveTick, decision tick).
 * Each step books under its own journal context with the due tick. The player must be locked.
 */
async function resolveDue(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  id: string,
  uptoTick: number,
): Promise<boolean> {
  let t = await loadTravel(tx, id);
  if (!t || t.status !== 'IN_PROGRESS') return false;
  let changed = false;
  if (t.controlTick !== null && t.controlOutcome === null) {
    const deadline = deadlineOf(params, t.controlTick);
    if (uptoTick < deadline) {
      // Open: the player may still decide. Tell them once, as soon as the control is reached.
      if (uptoTick >= t.controlTick) await noticeControl(tx, params, t, deadline);
      return false;
    }
    await setJournalContext(tx, { tick: deadline, actor: { type: 'SYSTEM' } });
    await resolveControl(tx, params, world, t, 'COOPERATE', deadline, true);
    t = (await loadTravel(tx, id))!;
    changed = true;
  }
  const arrivalTick = Math.max(t.arriveTick, t.controlResolvedTick ?? 0);
  if (uptoTick >= arrivalTick) {
    await setJournalContext(tx, { tick: arrivalTick, actor: { type: 'SYSTEM' } });
    await arrive(tx, params, t, arrivalTick);
    await noticeArrival(tx, params, t, arrivalTick);
    changed = true;
  }
  return changed;
}

const lockPlayer = (tx: Prisma.TransactionClient, playerId: string) =>
  tx.$queryRaw`SELECT 1 FROM "Player" WHERE "id" = ${playerId} FOR UPDATE`;

/**
 * Trips with something due up to `tick`: arrival reached, the decision window of a control over, or a
 * control reached whose notice does not exist yet.
 */
async function dueTravels(db: Db, params: GameParameters, tick: number, playerId?: string) {
  const timeout = params.travel.control_decision_timeout_ticks;
  const rows = await db.travel.findMany({
    where: {
      status: 'IN_PROGRESS',
      ...(playerId === undefined ? {} : { playerId }),
      OR: [{ arriveTick: { lte: tick } }, { controlOutcome: null, controlTick: { lte: tick } }],
    },
    select: { id: true, playerId: true, arriveTick: true, controlTick: true, controlOutcome: true },
    orderBy: [{ departTick: 'asc' }, { id: 'asc' }],
  });
  const resolvable = (t: (typeof rows)[number]) =>
    t.arriveTick <= tick || (t.controlOutcome === null && t.controlTick! <= tick - timeout);
  const unnoticed = await missingControlNotices(
    db,
    rows.filter((t) => !resolvable(t)).map((t) => t.id),
  );
  return rows.filter((t) => resolvable(t) || unnoticed.has(t.id));
}

/**
 * Lazy resolution before a request of the player (own transaction, before the request's own one, so
 * that it never holds market locks: no lock cycle with the tick job). Cheap when nothing is due.
 */
export async function resolveDueTravelFor(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
): Promise<void> {
  const tick = await currentTick(prisma);
  if ((await dueTravels(prisma, params, tick, playerId)).length === 0) return;
  await prisma.$transaction(async (tx) => {
    await lockPlayer(tx, playerId);
    const tickNow = await currentTick(tx);
    for (const t of await dueTravels(tx, params, tickNow, playerId))
      await resolveDue(tx, params, world, t.id, tickNow);
  });
}

/** Tick job, step 3 (game design README §4): resolves every trip due at `tick`. Returns the count. */
export async function travelStep(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  tick: number,
): Promise<number> {
  let resolved = 0;
  for (const t of await dueTravels(tx, params, tick)) {
    await lockPlayer(tx, t.playerId);
    if (await resolveDue(tx, params, world, t.id, tick)) resolved++;
  }
  return resolved;
}

/** POST /travel/control (inside the caller's transaction, runCommand). */
export async function decideControl(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
  decision: ControlDecision,
) {
  await lockPlayer(tx, playerId);
  const tick = await currentTick(tx);
  const current = await tx.travel.findFirst({
    where: { playerId, status: 'IN_PROGRESS' },
    select: { id: true },
  });
  // Something may have become due since the lazy resolution (e.g. the deadline in this very tick).
  if (current) await resolveDue(tx, params, world, current.id, tick);
  const t = current ? await loadTravel(tx, current.id) : null;
  if (!t || t.status !== 'IN_PROGRESS' || !isOpenControl(t, tick))
    throw new AppError(409, 'NO_OPEN_CONTROL', 'There is no police control waiting for your decision');
  await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId } });
  const result = await resolveControl(tx, params, world, t, decision, tick, false);
  // Arrival may already be due (control on the last segment, or a late decision).
  await resolveDue(tx, params, world, t.id, tick);
  return { control: result, ...(await travelView(tx, params, world, t.id)) };
}

/** The view of a trip including its control state for the player. */
async function travelView(db: Db, params: GameParameters, world: WorldRuntime, id: string) {
  const t = (await loadTravel(db, id))!;
  const tick = await currentTick(db);
  let control = null;
  if (t.controlTick !== null && tick >= t.controlTick) {
    // Only reached controls are visible: the plan is secret until then.
    const open = t.controlOutcome === null;
    let offer = null;
    if (open) {
      const player = await db.player.findUniqueOrThrow({ where: { id: t.playerId }, select: { cash: true } });
      const { cargo } = await carried(db, params, t.playerId, tick);
      const f = await travelFloats(db, t.id);
      const b = bust(params, cargo, f.policeAvg, t.lSchmuggel, player.cash);
      offer = {
        cargoBaseValue: b.cargoBaseValue,
        carriedCash: player.cash,
        bribeCost: b.bribeCost,
        bribeChance: b.bribeChance,
        bribePossible: b.bribePossible,
      };
    }
    const deadline = deadlineOf(params, t.controlTick);
    control = {
      tick: t.controlTick,
      decideUntilTick: deadline,
      decideUntil: new Date(tickStartMs(world.clock, deadline)),
      outcome: t.controlOutcome,
      ...(offer ?? {}),
    };
  }
  const arrivalTick = t.status === 'ARRIVED' ? t.arrivedTick! : t.arriveTick;
  return serialize({
    travel: {
      id: t.id,
      status: t.status,
      mode: t.mode,
      distanceKm: t.distanceKm,
      cost: t.cost,
      departTick: t.departTick,
      arriveTick: arrivalTick,
      departedAt: t.departedAt,
      arrivesAt: new Date(tickStartMs(world.clock, arrivalTick)),
      waitingForControl: t.status === 'IN_PROGRESS' && isOpenControl(t, tick),
      fromCity: citySummaryView(params, t.fromCity),
      toCity: citySummaryView(params, t.toCity),
      vehicle: t.vehicle
        ? { id: t.vehicle.id, vehicleType: vehicleTypeView(params, t.vehicle.vehicleType) }
        : null,
      control,
    },
  });
}

/** GET /travel/current: the trip in progress (after lazy resolution), or null. */
export async function getCurrentTravel(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  playerId: string,
) {
  const travel = await prisma.travel.findFirst({
    where: { playerId, status: 'IN_PROGRESS' },
    select: { id: true },
  });
  if (!travel) return { travel: null };
  return travelView(prisma, params, world, travel.id);
}

/** Account deletion (ADR-017): a trip in progress is cancelled; an open control lapses. */
export async function cancelTravelOnDeletion(tx: Prisma.TransactionClient, playerId: string) {
  await tx.travel.updateMany({ where: { playerId, status: 'IN_PROGRESS' }, data: { status: 'CANCELLED' } });
}
