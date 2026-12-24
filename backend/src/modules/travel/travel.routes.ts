import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { serialize } from '../../lib/serialize.js';
import { idempotencyKey, runCommand } from '../command/command-log.js';
import { decideControl, depart, getCurrentTravel, quoteTravel } from './travel.service.js';

const slug = z.string().regex(/^[a-z0-9_]{1,64}$/, 'must be a city slug');
const quoteQuerySchema = z.object({ to: slug }).strict();
const departSchema = z.object({ toCitySlug: slug, mode: z.enum(['TRAIN', 'VEHICLE']) }).strict();
const controlSchema = z.object({ decision: z.enum(['BRIBE', 'COOPERATE']) }).strict();

/** Travel (T-202, travel.md). Registered inside the authenticated scope (lazy resolution runs before). */
const travelRoutes: FastifyPluginAsync = async (app) => {
  app.get('/travel/current', async (request) =>
    getCurrentTravel(app.prisma, app.gameParams, app.world, request.user.pid),
  );

  app.get('/travel/quote', { config: { rateClass: 'travel' } }, async (request) => {
    const q = quoteQuerySchema.parse(request.query);
    return serialize(await quoteTravel(app.prisma, app.gameParams, app.world, request.user.pid, q.to));
  });

  app.post('/travel', { config: { rateClass: 'travel' } }, async (request, reply) => {
    const body = departSchema.parse(request.body);
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command: 'POST /travel',
        key: idempotencyKey(request.headers),
        body: request.body,
      },
      async (tx) => ({
        statusCode: 201,
        body: await depart(tx, app.gameParams, app.world, request.user.pid, {
          toSlug: body.toCitySlug,
          mode: body.mode,
        }),
      }),
    );
    return reply.status(result.statusCode).send(result.body);
  });

  app.post('/travel/control', { config: { rateClass: 'travel' } }, async (request, reply) => {
    const body = controlSchema.parse(request.body);
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command: 'POST /travel/control',
        key: idempotencyKey(request.headers),
        body: request.body,
      },
      async (tx) => ({
        statusCode: 200,
        body: serialize(await decideControl(tx, app.gameParams, app.world, request.user.pid, body.decision)),
      }),
    );
    return reply.status(result.statusCode).send(result.body);
  });
};

export default travelRoutes;
