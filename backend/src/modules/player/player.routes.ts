import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { paginationSchema } from '../../lib/pagination.js';
import { idempotencyKey, runCommand } from '../command/command-log.js';
import {
  getPlayerProfileByUserId,
  listMoneyTransactions,
  listOnlinePlayers,
  setStartCity,
} from './player.service.js';

const startCitySchema = z
  .object({ citySlug: z.string().regex(/^[a-z0-9_]{1,64}$/, 'must be a city slug') })
  .strict();

/** Registered inside the authenticated scope (see app.ts). */
const playerRoutes: FastifyPluginAsync = async (app) => {
  app.get('/me', async (request) => {
    const player = await getPlayerProfileByUserId(
      app.prisma,
      app.gameParams,
      app.world.clock,
      request.user.sub,
    );
    return { player };
  });

  /** T-125: choose the start city once (earth cities only). */
  app.post('/me/start-city', async (request, reply) => {
    const body = startCitySchema.parse(request.body);
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command: 'POST /players/me/start-city',
        key: idempotencyKey(request.headers),
        body: request.body,
      },
      async (tx) => ({
        statusCode: 200,
        body: await setStartCity(tx, app.gameParams, app.world.clock, request.user.pid, body.citySlug),
      }),
    );
    return reply.status(result.statusCode).send(result.body);
  });

  app.get('/me/transactions', { config: { rateClass: 'lists' } }, async (request) => {
    const page = paginationSchema.parse(request.query);
    return listMoneyTransactions(app.prisma, request.user.pid, page);
  });

  // Paged (ADR-026 point 2); default 100 as before T-804 (A4 only shows `count`, the total).
  const onlinePageSchema = paginationSchema.extend({ limit: paginationSchema.shape.limit.default(100) });
  app.get('/online', { config: { rateClass: 'lists', etag: true } }, async (request) =>
    listOnlinePlayers(app.prisma, app.tickCache, onlinePageSchema.parse(request.query)),
  );
};

export default playerRoutes;
