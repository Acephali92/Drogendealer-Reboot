/**
 * World clock and tick job (T-104, TD-023).
 *
 * - The world clock (WORLD_EPOCH, tick length from parameters.toml) maps server time to ticks.
 * - Every started tick has a WorldTick row; the row is the idempotency key: a tick is processed at most
 *   once, also with several backend instances (advisory lock + primary key).
 * - Tick 0 is the world creation and is never processed. Journal rows between two ticks carry the last
 *   started tick (currentTick).
 * - Steps of a tick follow the order of the game design README §4. Implemented so far: 1 events and
 *   2 markets (economy.md §5), 3 travel (T-202), calendar event messages (F-CTY-04, T-131) in step 1. NPC flows, businesses, laundering, clans and player state follow
 *   with their tasks and hook in here in that order.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import {
  createTickClock,
  dueTicks,
  isoDate,
  markets,
  marketTickSteps,
  msUntilNextTick,
  startedCalendarEvents,
  targetStock,
  tickAt,
  tickStartMs,
  type GameParameters,
  type TickClock,
} from '../../domain/index.js';
import { setJournalContext } from '../journal/context.js';
import { exactFloat } from '../../lib/float.js';
import { isDayStart, papersStep } from '../laundering/papers.service.js';
import { travelStep } from '../travel/travel.service.js';
import { clanBallotStep } from '../clans/election.service.js';
import { setMarketChangeContext } from './market-journal.js';
import { lockTickExclusive } from './tick-lock.js';

/** Runtime of the world: clock, secret seed and the active parameter version. */
export interface WorldRuntime {
  readonly clock: TickClock;
  /** Secret server seed (F-GLB-01). Never logged, never stored. */
  readonly seed: string;
  readonly seedFingerprint: string;
  /** SHA-256 of the loaded parameters.toml text (ParameterSet.hash). */
  readonly parameterSetHash: string;
}

export class WorldMismatchError extends Error {
  constructor(field: 'WORLD_EPOCH' | 'GAME_SEED', stored: string, configured: string) {
    super(
      `World mismatch: ${field} differs from the value this world was created with ` +
        `(stored ${stored}, configured ${configured}). Changing it would shift every tick and every ` +
        `random decision of the persistent world (ADR-016). Restore the original value.`,
    );
    this.name = 'WorldMismatchError';
  }
}

/** Thrown at startup if the database does not run in UTC (T-133, TD-032). */
export class DatabaseTimeZoneError extends Error {
  constructor(timeZone: string) {
    super(
      `Database TimeZone is ${timeZone}, but UTC is required: Prisma writes timestamps in UTC, ` +
        `defaults such as WorldTick.startedAt use the session time zone, and heat ticks are derived ` +
        `from comparing both (TD-032). Set timezone = 'UTC' on the server or add ` +
        `options=-c%20timezone%3DUTC to DATABASE_URL.`,
    );
    this.name = 'DatabaseTimeZoneError';
  }
}

/** Fail-closed startup check (like epoch and seed): the database session must run in UTC. */
export async function assertDatabaseUtc(db: Db): Promise<void> {
  const [row] = await db.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`;
  const timeZone = row?.TimeZone ?? 'unknown';
  if (timeZone !== 'UTC' && timeZone !== 'Etc/UTC') throw new DatabaseTimeZoneError(timeZone);
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Creates the world on first start; afterwards epoch and seed must match what is stored.
 * Stores and registers the loaded parameter version. Returns the runtime of the world.
 */
export async function bootstrapWorld(
  prisma: PrismaClient,
  opts: { params: GameParameters; parameterText: string; epochMs: number; seed: string },
): Promise<WorldRuntime> {
  const seedFingerprint = sha256(opts.seed);
  const clock = createTickClock(opts.epochMs, opts.params.meta.tick_minutes * 60_000);

  const existing = await prisma.world.findUnique({ where: { id: 1 } });
  if (!existing) {
    await prisma.world.createMany({
      data: [{ id: 1, epochMs: BigInt(opts.epochMs), seedFingerprint }],
      skipDuplicates: true,
    });
  }
  const world = await prisma.world.findUniqueOrThrow({ where: { id: 1 } });
  if (world.epochMs !== BigInt(opts.epochMs)) {
    throw new WorldMismatchError(
      'WORLD_EPOCH',
      new Date(Number(world.epochMs)).toISOString(),
      new Date(opts.epochMs).toISOString(),
    );
  }
  if (world.seedFingerprint !== seedFingerprint) {
    throw new WorldMismatchError(
      'GAME_SEED',
      `fingerprint ${world.seedFingerprint.slice(0, 12)}…`,
      'another seed',
    );
  }

  const parameterSetHash = sha256(opts.parameterText);
  await prisma.parameterSet.createMany({
    data: [{ hash: parameterSetHash, version: opts.params.meta.version, content: opts.parameterText }],
    skipDuplicates: true,
  });
  return Object.freeze({ clock, seed: opts.seed, seedFingerprint, parameterSetHash });
}

/** The last started tick: journal rows of player actions between two ticks carry it (REVIEW G-1). */
export async function currentTick(db: Db): Promise<number> {
  const row = await db.worldTick.aggregate({ _max: { tick: true } });
  return row._max.tick ?? 0;
}

/** The last processed tick (> 0), or null if the job has never run in this world. */
export async function lastProcessedTick(db: Db): Promise<number | null> {
  const row = await db.worldTick.aggregate({ where: { tick: { gt: 0 } }, _max: { tick: true } });
  return row._max.tick ?? null;
}

/**
 * Creates the missing markets of parameters.toml at their target stock (cause INITIAL). Existing
 * markets are never changed (ADR-016). Part of T-102.
 */
export async function initMarkets(prisma: PrismaClient, params: GameParameters): Promise<number> {
  const [cities, commodities, existing] = await Promise.all([
    prisma.city.findMany({ select: { id: true, slug: true } }),
    prisma.commodity.findMany({ select: { id: true, slug: true } }),
    prisma.marketState.findMany({ select: { cityId: true, commodityId: true } }),
  ]);
  const cityId = new Map(cities.map((c) => [c.slug, c.id]));
  const commodityId = new Map(commodities.map((c) => [c.slug, c.id]));
  const have = new Set(existing.map((m) => `${m.cityId}/${m.commodityId}`));
  const missing = markets(params, 'all').flatMap(([cid, g]) => {
    const c = cityId.get(cid);
    const k = commodityId.get(g);
    if (c === undefined || k === undefined || have.has(`${c}/${k}`)) return [];
    return [{ cityId: c, commodityId: k, stock: targetStock(params, cid, g) }];
  });
  if (missing.length === 0) return 0;
  await prisma.$transaction(async (tx) => {
    await setJournalContext(tx, { tick: await currentTick(tx), actor: { type: 'SYSTEM' } });
    // Raw insert so that the float stock arrives bit-exactly (exactFloat); ids are UUIDs here.
    for (const m of missing) {
      await tx.$executeRaw`
        INSERT INTO "MarketState" ("id", "cityId", "commodityId", "stock", "updatedAt")
        VALUES (${randomUUID()}, ${m.cityId}, ${m.commodityId}, ${exactFloat(m.stock)}, now())`;
    }
  });
  return missing.length;
}

export interface MarketStateRow {
  readonly id: string;
  readonly city: string;
  readonly good: string;
  readonly stock: number;
  readonly noise: number;
  readonly activeEvent: string | null;
  readonly eventTicksLeft: number;
}

/**
 * All market states with their slugs, read bit-exactly. Raw SQL on purpose: Prisma 6 model reads
 * (findMany/findUnique) also round floats to about 16 significant digits (TD-023, see exactFloat).
 */
export function readMarketStates(db: Db): Promise<MarketStateRow[]> {
  return db.$queryRaw<MarketStateRow[]>`
    SELECT m."id", c."slug" AS "city", g."slug" AS "good", m."stock", m."noise", m."activeEvent", m."eventTicksLeft"
    FROM "MarketState" m
    JOIN "City" c ON c."id" = m."cityId"
    JOIN "Commodity" g ON g."id" = m."commodityId"
    ORDER BY c."slug", g."slug"`;
}

/**
 * Processes one tick (game design README §4), exactly once per world. Returns false if the tick was
 * already processed (also by another instance), true otherwise. Tick 0 is never processed.
 */
export async function processTick(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  tick: number,
): Promise<boolean> {
  if (!Number.isSafeInteger(tick) || tick < 1)
    throw new RangeError(`invalid tick ${tick} (tick 0 is the world creation)`);
  return prisma.$transaction(
    async (tx) => {
      // First lock of the tick: waits for running player actions, which hold it shared (T-134).
      await lockTickExclusive(tx);
      const started = await tx.$executeRaw`
        INSERT INTO "WorldTick" ("tick", "parameterSetHash") VALUES (${tick}, ${world.parameterSetHash})
        ON CONFLICT ("tick") DO NOTHING`;
      if (started === 0) return false;
      await setJournalContext(tx, { tick, actor: { type: 'SYSTEM' }, correlationId: randomUUID() });

      // Step 1: calendar events (F-CTY-04, T-131) – ticker message when an event starts. Their effects
      // need no state: trade and travel read them from the date of the tick.
      await calendarStep(tx, params, world, tick);
      // Steps 1 and 2: market events (F-ECO-09) and markets (F-ECO-04/05/06).
      await tickMarkets(tx, params, world, tick);
      // Step 3: travel – controls past their decision window and arrivals (F-TRV-04/06, T-202).
      await travelStep(tx, params, world, tick);
      // Clans: end due ballots (election of the godfather, no-confidence vote) and start an election for an
      // inactive godfather (F-CLN-08/09, T-309).
      await clanBallotStep(tx, params, tick);
      // Step 5: laundering – "Papers" once per game day (F-ML-09, T-121).
      if (isDayStart(params, tick)) await papersStep(tx, params, world, tick);

      await tx.worldTick.update({ where: { tick }, data: { finishedAt: new Date() } });
      return true;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}

/** Ticker type of a calendar event that starts with this tick (API-CONTRACT). */
export const CALENDAR_EVENT_STARTED = 'CALENDAR_EVENT_STARTED';

/**
 * One ticker message per occurrence of a calendar event, on the first tick of its first day. The id
 * is derived from the event and its start date, so catching up or repeating a tick writes nothing twice.
 */
async function calendarStep(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  tick: number,
) {
  const started = startedCalendarEvents(params, world.clock, tick);
  if (started.length === 0) return;
  const createdAt = new Date(tickStartMs(world.clock, tick));
  await tx.tickerEvent.createMany({
    data: started.map((o) => {
      const ev = params.calendar_events![o.key]!;
      const city = params.city[ev.city]!;
      const from = isoDate(o.from);
      return {
        id: `calendar-${o.key}-${from}`,
        type: CALENDAR_EVENT_STARTED,
        message: `${ev.name} in ${city.name} hat begonnen.`,
        data: { key: o.key, city: ev.city, from, to: isoDate(o.to) },
        createdAt,
      };
    }),
    skipDuplicates: true,
  });
}

async function tickMarkets(
  tx: Prisma.TransactionClient,
  params: GameParameters,
  world: WorldRuntime,
  tick: number,
) {
  const valid = new Set(markets(params, 'all').map(([cid, g]) => `${cid}/${g}`));
  const states = await readMarketStates(tx);
  for (const m of states) {
    const cid = m.city;
    const g = m.good;
    if (!valid.has(`${cid}/${g}`)) continue; // not a market of parameters.toml (e.g. foreign good)
    const { eventStart, step, result } = marketTickSteps(params, world.seed, tick, cid, g, {
      stock: m.stock,
      noise: m.noise,
      activeEvent: m.activeEvent,
      eventTicksLeft: m.eventTicksLeft,
    });
    if (eventStart) {
      await setMarketChangeContext(tx, {
        cause: 'EVENT',
        detail: {
          event: eventStart.event,
          u: eventStart.u,
          shock: eventStart.shock,
          duration: eventStart.duration,
        },
      });
      await tx.$executeRaw`
        UPDATE "MarketState"
        SET "stock" = ${exactFloat(eventStart.stockAfterShock)}, "activeEvent" = ${eventStart.event},
            "eventTicksLeft" = ${eventStart.duration}, "updatedAt" = now()
        WHERE "id" = ${m.id}`;
    }
    await setMarketChangeContext(tx, { cause: 'TICK', detail: { ...step } });
    // Raw update so that stock and noise arrive bit-exactly (exactFloat, TD-023).
    await tx.$executeRaw`
      UPDATE "MarketState"
      SET "stock" = ${exactFloat(result.stock)}, "noise" = ${exactFloat(result.noise)},
          "activeEvent" = ${result.activeEvent}, "eventTicksLeft" = ${result.eventTicksLeft}, "updatedAt" = now()
      WHERE "id" = ${m.id}`;
  }
}

/**
 * Runs all due ticks in order (catch-up after a restart). On a world where the job never ran, only the
 * current tick is due. Returns the processed ticks.
 */
export async function runDueTicks(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  nowMs: number,
): Promise<number[]> {
  if (nowMs < world.clock.epochMs) return [];
  const processed: number[] = [];
  for (const tick of dueTicks(world.clock, await lastProcessedTick(prisma), nowMs)) {
    if (tick < 1) continue;
    if (await processTick(prisma, params, world, tick)) processed.push(tick);
  }
  return processed;
}

/** Retry delay after a failed run. */
const RETRY_MS = 10_000;

/** In-process scheduler: catches up, then wakes at every tick boundary. stop() waits for a running tick. */
export function startTickScheduler(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  log: FastifyBaseLogger,
): { stop: () => Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const schedule = (ms: number) => {
    if (!stopped) timer = setTimeout(() => (running = run()), ms);
  };
  const run = async () => {
    let delay = RETRY_MS;
    try {
      const now = Date.now();
      const done = await runDueTicks(prisma, params, world, now);
      if (done.length > 0)
        log.info({ from: done[0], to: done.at(-1), count: done.length }, 'Ticks processed');
      const after = Date.now();
      delay =
        after < world.clock.epochMs ? world.clock.epochMs - after : msUntilNextTick(world.clock, after) + 50;
    } catch (err) {
      log.error({ err }, 'Tick processing failed, retrying');
    }
    schedule(delay);
  };
  running = run();

  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running.catch(() => undefined);
    },
  };
}

/** Clock view for the API (GET /world/clock). */
export async function worldClockView(
  prisma: PrismaClient,
  params: GameParameters,
  world: WorldRuntime,
  nowMs: number,
) {
  const tickLengthMs = world.clock.tickLengthMs;
  const beforeEpoch = nowMs < world.clock.epochMs;
  const tick = beforeEpoch ? null : tickAt(world.clock, nowMs);
  return {
    tick,
    lastProcessedTick: await lastProcessedTick(prisma),
    tickStartedAt: tick === null ? null : new Date(world.clock.epochMs + tick * tickLengthMs),
    nextTickAt: new Date(beforeEpoch ? world.clock.epochMs : nowMs + msUntilNextTick(world.clock, nowMs)),
    tickMinutes: params.meta.tick_minutes,
  };
}
