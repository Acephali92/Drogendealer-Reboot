/**
 * Test-only data factories. Catalog rows use real technical keys from parameters.toml
 * (e.g. "berlin", "gras"); their values and fictional display names come from the parameters
 * (data model v2). Catalog rows are upserted because syncCatalog creates them at startup and
 * truncateAll removes them between tests.
 */
import type { FastifyInstance } from 'fastify';
import type { ClanRole, EquipmentSlot, Prisma } from '@prisma/client';
import { type JournalActor, setJournalContext } from '../src/modules/journal/context.js';
import { currentTick } from '../src/modules/world/world-clock.js';
import { bookMoney } from '../src/modules/money/ledger.js';
import { register } from './helpers.js';

let seq = 0;
const next = () => ++seq;

export const TEST_PASSWORD = 'password-123';

export async function createUser(app: FastifyInstance, name = `player_${next()}`) {
  const res = await register(app, {
    email: `${name}@example.com`,
    username: name,
    password: TEST_PASSWORD,
    ageConfirmed: true,
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
  const body = res.json<{ accessToken: string; user: { id: string; playerId: string } }>();
  return { token: body.accessToken, userId: body.user.id, playerId: body.user.playerId, name };
}

/**
 * Runs `fn` in a transaction with a journal context (TD-022), as every writing service does.
 * Defaults: tick 0, actor SYSTEM, a fresh correlationId.
 */
export function inJournal<T>(
  app: FastifyInstance,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ctx: { tick?: number; actor?: JournalActor; correlationId?: string } = {},
): Promise<T> {
  return app.prisma.$transaction(async (tx) => {
    await setJournalContext(tx, {
      tick: ctx.tick ?? 0,
      actor: ctx.actor ?? { type: 'SYSTEM' },
      ...(ctx.correlationId === undefined ? {} : { correlationId: ctx.correlationId }),
    });
    return fn(tx);
  });
}

/** Registers a started tick (WorldTick) so journal rows may reference it (FK, TD-023). */
export async function startTick(app: FastifyInstance, tick: number) {
  await app.prisma.worldTick.createMany({
    data: [{ tick, parameterSetHash: app.world.parameterSetHash }],
    skipDuplicates: true,
  });
}

const upsertSlug = <T>(find: () => Promise<T | null>, create: () => Promise<T>) =>
  find().then((row) => row ?? create());

/** Location by key from [city.*] or [space_location.*]. */
export function createCity(app: FastifyInstance, slug: string) {
  return upsertSlug(
    () => app.prisma.city.findUnique({ where: { slug } }),
    () => app.prisma.city.create({ data: { slug } }),
  );
}

/** Good by key from [goods.*]. */
export function createCommodity(app: FastifyInstance, slug: string) {
  return upsertSlug(
    () => app.prisma.commodity.findUnique({ where: { slug } }),
    () => app.prisma.commodity.create({ data: { slug } }),
  );
}

/** Vehicle type by key from [vehicles.*]. */
export function createVehicleType(app: FastifyInstance, slug: string) {
  return upsertSlug(
    () => app.prisma.vehicleType.findUnique({ where: { slug } }),
    () => app.prisma.vehicleType.create({ data: { slug } }),
  );
}

/** Equipment type by key from [weapons.*] (WEAPON) or [armor.*] (ARMOR). */
export function createEquipmentType(app: FastifyInstance, slug: string, slot: EquipmentSlot) {
  return upsertSlug(
    () => app.prisma.equipmentType.findUnique({ where: { slug } }),
    () => app.prisma.equipmentType.create({ data: { slug, slot } }),
  );
}

/** Market state of a good in a city (journalled as INITIAL). */
export function setMarket(app: FastifyInstance, cityId: string, commodityId: string, stock = 500) {
  return inJournal(app, (tx) => tx.marketState.create({ data: { cityId, commodityId, stock } }));
}

/** Adds a lot to a player's inventory together with its movement journal entry. */
export async function addLot(
  app: FastifyInstance,
  playerId: string,
  commodityId: string,
  quantity: number,
  costBasis = 0n,
  acquiredTick?: number,
) {
  const before = await app.prisma.inventoryLot.aggregate({
    where: { playerId, commodityId },
    _sum: { quantity: true },
  });
  await inJournal(
    app,
    async (tx) => {
      const tick = acquiredTick ?? (await currentTick(tx));
      await tx.inventoryLot.create({
        data: { playerId, commodityId, quantity, costBasis, acquiredTick: tick },
      });
      await tx.inventoryMovement.create({
        data: {
          playerId,
          commodityId,
          delta: quantity,
          quantityAfter: (before._sum.quantity ?? 0) + quantity,
          reason: 'ADMIN',
        },
      });
    },
    { actor: { type: 'ADMIN' } },
  );
}

/**
 * Sets cash and/or bank of a player with ADMIN bookings. Direct updates of the projection are refused
 * by the database at COMMIT (G-8).
 */
export async function setMoney(
  app: FastifyInstance,
  playerId: string,
  target: { cash?: bigint; bank?: bigint },
) {
  const p = await app.prisma.player.findUniqueOrThrow({
    where: { id: playerId },
    select: { cash: true, bank: true },
  });
  await inJournal(
    app,
    async (tx) => {
      if (target.cash !== undefined && target.cash !== p.cash) {
        await bookMoney(tx, { playerId, account: 'CASH', amount: target.cash - p.cash, reason: 'ADMIN' });
      }
      if (target.bank !== undefined && target.bank !== p.bank) {
        await bookMoney(tx, { playerId, account: 'BANK', amount: target.bank - p.bank, reason: 'ADMIN' });
      }
    },
    { actor: { type: 'ADMIN' } },
  );
}

export async function createClan(
  app: FastifyInstance,
  tag: string,
  members: { playerId: string; role: ClanRole }[],
  treasuryCash = 0n,
) {
  // An opening balance goes through the treasury journal: the projection check (G-8) requires it.
  return inJournal(
    app,
    async (tx) => {
      const clan = await tx.clan.create({
        data: { name: `Clan ${tag}`, tag, treasuryCash, members: { create: members } },
      });
      if (treasuryCash !== 0n) {
        await tx.clanTreasuryTransaction.create({
          data: {
            clanId: clan.id,
            account: 'CASH',
            amount: treasuryCash,
            balanceAfter: treasuryCash,
            reason: 'ADMIN',
          },
        });
      }
      return clan;
    },
    { actor: { type: 'ADMIN' } },
  );
}

export const auth = (token: string) => ({ authorization: `Bearer ${token}` });

/**
 * A trip in progress written directly (for read tests that do not go through POST /travel): departed at
 * tick 0, no control planned, arrival far in the future so that no lazy resolution touches it.
 */
export async function addTravel(
  app: FastifyInstance,
  t: { playerId: string; fromCityId: string; toCityId: string; vehicleId?: string; arriveTick?: number },
) {
  const arriveTick = t.arriveTick ?? 1_000_000;
  return app.prisma.travel.create({
    data: {
      playerId: t.playerId,
      vehicleId: t.vehicleId ?? null,
      fromCityId: t.fromCityId,
      toCityId: t.toCityId,
      mode: t.vehicleId ? 'VEHICLE' : 'TRAIN',
      distanceKm: 100,
      cost: 0n,
      departTick: 0,
      arriveTick,
      segments: 1,
      pSeg: 0,
      policeAvg: 0,
      startHeat: 0,
      cargoHeat: 0,
      hide: 0,
      lSchmuggel: 0,
      arrivesAt: new Date(app.world.clock.epochMs + arriveTick * app.world.clock.tickLengthMs),
    },
  });
}
