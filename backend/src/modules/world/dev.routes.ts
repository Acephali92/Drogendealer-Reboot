/**
 * Development tools (TD-028). Registered only with DEV_TOOLS=on, which production refuses at start
 * (src/config/env.ts). POST /dev/ticks is a time-lapse: it processes the next ticks right away with the
 * very code of the tick job (processTick), so markets, trips, controls and notifications behave as in
 * the real job. The world clock (epoch, tick length) stays untouched; the scheduler simply waits until
 * the wall clock has caught up with the ticks processed ahead of time.
 */
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { lastProcessedTick, processTick } from './world-clock.js';

const ticksSchema = z.object({ count: z.number().int().min(1).max(100) }).strict();

const devRoutes: FastifyPluginAsync = async (app) => {
  app.post('/dev/ticks', async (request) => {
    const { count } = ticksSchema.parse(request.body);
    const from = ((await lastProcessedTick(app.prisma)) ?? 0) + 1;
    const processed: number[] = [];
    for (let tick = from; tick < from + count; tick++) {
      if (await processTick(app.prisma, app.gameParams, app.world, tick)) processed.push(tick);
    }
    return { processed, tick: (await lastProcessedTick(app.prisma)) ?? 0 };
  });
};

export default devRoutes;
