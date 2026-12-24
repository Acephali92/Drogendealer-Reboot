import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { LAUNDERING_TIERS } from '../../domain/index.js';
import { serialize } from '../../lib/serialize.js';
import { idempotencyKey, runCommand } from '../command/command-log.js';
import { getLaunderingOverview, launder } from './laundering.service.js';
import { getLoanSharkStatus, takeLoan } from './loan-shark.service.js';

/** Money as a decimal string of whole cents (ADR-019), positive. */
const cents = z
  .string()
  .regex(/^[1-9]\d{0,17}$/, 'must be a positive integer amount of cents as a string')
  .transform((v) => BigInt(v));

const launderSchema = z.object({ tier: z.enum(LAUNDERING_TIERS), amount: cents }).strict();

/** Laundering and loan shark (T-121, ADR-023). Registered inside the authenticated scope. */
const launderingRoutes: FastifyPluginAsync = async (app) => {
  app.get('/laundering', async (request) =>
    serialize(await getLaunderingOverview(app.prisma, app.gameParams, app.world, request.user.pid)),
  );

  app.post('/laundering', { config: { rateClass: 'finance' } }, async (request, reply) => {
    const body = launderSchema.parse(request.body);
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command: 'POST /laundering',
        key: idempotencyKey(request.headers),
        body: request.body,
      },
      async (tx) => ({
        statusCode: 200,
        body: serialize(
          await launder(tx, app.gameParams, app.world, request.user.pid, body.tier, body.amount),
        ),
      }),
    );
    return reply.status(result.statusCode).send(result.body);
  });

  app.get('/loan-shark', async (request) =>
    serialize(await getLoanSharkStatus(app.prisma, app.gameParams, request.user.pid)),
  );

  app.post('/loan-shark', { config: { rateClass: 'finance' } }, async (request, reply) => {
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command: 'POST /loan-shark',
        key: idempotencyKey(request.headers),
        body: request.body ?? null,
      },
      async (tx) => ({
        statusCode: 201,
        body: serialize(await takeLoan(tx, app.gameParams, request.user.pid)),
      }),
    );
    return reply.status(result.statusCode).send(result.body);
  });
};

export default launderingRoutes;
