import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { corsOrigins, type Env } from './config/env.js';
import prismaPlugin from './plugins/prisma.js';
import rateLimitPlugin from './plugins/rate-limit.js';
import etagPlugin from './plugins/etag.js';
import { TickCache } from './lib/tick-cache.js';
import { logSerializers } from './lib/log.js';
import { startMaintenance } from './modules/maintenance/maintenance.js';
import { MemoryRateLimitStore } from './lib/rate-limit/store.js';
import { loadGameParameterFile, type LoadedGameParameters } from './config/parameters.js';
import { syncCatalog } from './modules/catalog/catalog.js';
import {
  assertDatabaseUtc,
  bootstrapWorld,
  initMarkets,
  startTickScheduler,
  type WorldRuntime,
} from './modules/world/world-clock.js';
import type { GameParameters } from './domain/index.js';
import authPlugin from './plugins/auth.js';
import errorsPlugin from './plugins/errors.js';
import healthRoutes from './modules/health/health.routes.js';
import imageRoutes from './modules/images/images.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import playerRoutes from './modules/player/player.routes.js';
import accountRoutes from './modules/account/account.routes.js';
import worldRoutes from './modules/world/world.routes.js';
import inventoryRoutes from './modules/inventory/inventory.routes.js';
import vehicleRoutes from './modules/vehicles/vehicles.routes.js';
import equipmentRoutes from './modules/equipment/equipment.routes.js';
import travelRoutes from './modules/travel/travel.routes.js';
import { resolveDueTravelFor } from './modules/travel/travel.service.js';
import clanRoutes from './modules/clans/clans.routes.js';
import rankingRoutes from './modules/rankings/rankings.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';
import tickerRoutes from './modules/ticker/ticker.routes.js';
import launderingRoutes from './modules/laundering/laundering.routes.js';
import tradeRoutes from './modules/trade/trade.routes.js';
import devRoutes from './modules/world/dev.routes.js';
import realWorldRoutes from './modules/real-world/real-world.routes.js';
import { loadRealWorldData, unmatchedCityKeys, type RealWorldData } from './modules/real-world/real-world.js';

export const API_PREFIX = '/api/v1';

declare module 'fastify' {
  interface FastifyInstance {
    /** Validated, frozen game parameters (T-101). */
    gameParams: GameParameters;
    /** World clock, secret seed and active parameter version (T-104, TD-023). */
    world: WorldRuntime;
    /** Real-world datasets, information only, never used by game rules (ADR-025, T-128). */
    realWorld: RealWorldData;
    /** Lists computed at most once per tick (T-804, TD-035); cleared on account deletion. */
    tickCache: TickCache;
  }
}

export interface BuildAppOptions {
  /** Pre-loaded parameters with their file text (tests); otherwise loaded from env.GAME_PARAMETERS_PATH. */
  gameParams?: LoadedGameParameters;
}

export async function buildApp(env: Env, options: BuildAppOptions = {}): Promise<FastifyInstance> {
  // Fail fast before anything else starts: an invalid parameter file must not boot a server.
  const parameterWarnings: string[] = [];
  const loaded =
    options.gameParams ??
    loadGameParameterFile(env.GAME_PARAMETERS_PATH, (warnings) =>
      parameterWarnings.push(...warnings.map((w) => `${w.path}: ${w.message}`)),
    );
  const gameParams = loaded.params;
  const realWorld = loadRealWorldData(env.REAL_WORLD_DATA_DIR);

  const app = Fastify({
    // No client IP in the request log (logSerializers, ADR-015).
    logger: { level: env.LOG_LEVEL, serializers: logSerializers },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 64 * 1024,
  });

  app.decorate('gameParams', gameParams);
  app.log.info(
    { parametersVersion: gameParams.meta.version, tickMinutes: gameParams.meta.tick_minutes },
    'Game parameters loaded',
  );
  for (const warning of parameterWarnings) app.log.warn({ warning }, 'Game parameter warning');
  app.decorate('realWorld', realWorld);
  const unmatched = unmatchedCityKeys(realWorld, gameParams);
  if (unmatched.length > 0) {
    app.log.info(
      { keys: unmatched },
      'Real-world data for keys that are no city of the parameters (not served)',
    );
  }
  for (const name of env.devDefaults) {
    app.log.warn({ setting: name }, `${name} not set: using the development default (never in production)`);
  }
  if (env.DEV_TOOLS === 'on') {
    app.log.warn(
      'DEV_TOOLS=on: development endpoints such as POST /dev/ticks are active (never in production)',
    );
  }

  await app.register(errorsPlugin);
  await app.register(helmet);
  await app.register(cors, { origin: corsOrigins(env.CORS_ORIGIN), credentials: true });
  // Rate limits per action class, IP (/64 for IPv6) and account; sliding window in memory (T-804).
  await app.register(rateLimitPlugin, {
    enabled: env.RATE_LIMIT === 'on',
    rules: env.rateLimits,
    store: new MemoryRateLimitStore(env.RATE_LIMIT_MAX_KEYS),
  });
  // ETag / 304 for routes with config.etag (T-804).
  await app.register(etagPlugin);
  await app.register(prismaPlugin, { databaseUrl: env.DATABASE_URL });
  // Catalog keys (goods, locations, vehicle/equipment types) must match parameters.toml (data model v2).
  // World clock and seed must match the stored world (ADR-016); missing markets are created (T-104).
  try {
    // Timestamps are compared across Prisma (UTC) and DB defaults (session time zone): UTC only (TD-032).
    await assertDatabaseUtc(app.prisma);
    await syncCatalog(app.prisma, gameParams);
    const world = await bootstrapWorld(app.prisma, {
      params: gameParams,
      parameterText: loaded.text,
      epochMs: Date.parse(env.WORLD_EPOCH),
      seed: env.GAME_SEED,
    });
    app.decorate('world', world);
    // Lists computed at most once per tick (T-804, ADR-026 point 2).
    app.decorate('tickCache', new TickCache());
    const created = await initMarkets(app.prisma, gameParams);
    if (created > 0) app.log.info({ created }, 'Markets created');
  } catch (err) {
    await app.close();
    throw err;
  }
  if (env.TICK_SCHEDULER === 'on') {
    const scheduler = startTickScheduler(app.prisma, gameParams, app.world, app.log);
    // preClose runs before every onClose hook: the scheduler stops (and finishes a running tick)
    // before the database connection closes.
    app.addHook('preClose', () => scheduler.stop());
    // Retention jobs (T-605): in the process that runs the tick job; idempotent, hourly.
    const maintenance = startMaintenance(app.prisma, app.log);
    app.addHook('preClose', async () => maintenance.stop());
  }
  await app.register(authPlugin, { secret: env.JWT_SECRET, accessTokenTtl: env.ACCESS_TOKEN_TTL });

  await app.register(
    async (api) => {
      await api.register(healthRoutes);
      await api.register(imageRoutes);
      await api.register(authRoutes, {
        prefix: '/auth',
        refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
        fingerprintSecret: env.FINGERPRINT_SECRET,
      });

      // Everything below requires a valid access token.
      await api.register(async (game) => {
        game.addHook('onRequest', app.authenticate);
        // Lazy resolution of due trips (T-202) before every request of the player, in its own transaction.
        game.addHook('preHandler', async (request) => {
          await resolveDueTravelFor(app.prisma, app.gameParams, app.world, request.user.pid);
        });
        await game.register(playerRoutes, { prefix: '/players' });
        await game.register(accountRoutes, { prefix: '/players' });
        await game.register(worldRoutes);
        await game.register(realWorldRoutes);
        await game.register(inventoryRoutes);
        await game.register(vehicleRoutes);
        await game.register(equipmentRoutes);
        await game.register(travelRoutes);
        await game.register(clanRoutes);
        await game.register(rankingRoutes);
        await game.register(notificationRoutes);
        await game.register(tickerRoutes);
        await game.register(launderingRoutes);
        await game.register(tradeRoutes);
        // Time-lapse and other development tools (TD-028); production refuses DEV_TOOLS=on at start.
        if (env.DEV_TOOLS === 'on') await game.register(devRoutes);
      });
    },
    { prefix: API_PREFIX },
  );

  return app;
}
