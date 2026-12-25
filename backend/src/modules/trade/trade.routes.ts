import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { slugParamSchema } from '../../lib/pagination.js';
import { serialize } from '../../lib/serialize.js';
import { idempotencyKey, runCommand } from '../command/command-log.js';
import { executeTrade, quoteTrade } from './trade.service.js';

const side = z.enum(['BUY', 'SELL']);
const quantity = z.coerce.number().int().min(1).max(1_000_000);

const quoteQuerySchema = z
  .object({ commodityId: z.string().min(1).max(64), side, quantity: quantity.optional() })
  .strict();

const tradeBodySchema = z
  .object({
    cityId: z.string().min(1).max(64),
    commodityId: z.string().min(1).max(64),
    side,
    quantity: z.number().int().min(1).max(1_000_000),
    /** Total from the quote as a cent string; protects against price changes (trade.slippage_tolerance). */
    expectedTotal: z
      .string()
      .regex(/^\d{1,18}$/, 'must be an amount of cents as a string')
      .transform((v) => BigInt(v))
      .optional(),
  })
  .strict();

/** Trading (T-106, trade.md). Registered inside the authenticated scope. */
const tradeRoutes: FastifyPluginAsync = async (app) => {
  app.get('/cities/:slug/market/quote', { config: { rateClass: 'trade' } }, async (request) => {
    const { slug } = slugParamSchema.parse(request.params);
    const q = quoteQuerySchema.parse(request.query);
    return serialize(
      await quoteTrade(app.prisma, app.gameParams, app.world, request.user.pid, {
        citySlug: slug,
        commodityId: q.commodityId,
        side: q.side,
        ...(q.quantity === undefined ? {} : { quantity: q.quantity }),
      }),
    );
  });

  app.post('/trade', { config: { rateClass: 'trade' } }, async (request, reply) => {
    const body = tradeBodySchema.parse(request.body);
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command: 'POST /trade',
        key: idempotencyKey(request.headers),
        body: request.body,
      },
      async (tx) => ({
        statusCode: 200,
        body: serialize(
          await executeTrade(tx, app.gameParams, app.world, request.user.pid, {
            cityId: body.cityId,
            commodityId: body.commodityId,
            side: body.side,
            quantity: body.quantity,
            ...(body.expectedTotal === undefined ? {} : { expectedTotal: body.expectedTotal }),
          }),
        ),
      }),
    );
    return reply.status(result.statusCode).send(result.body);
  });
};

export default tradeRoutes;
