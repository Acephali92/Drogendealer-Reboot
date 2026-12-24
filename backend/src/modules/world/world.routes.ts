import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { slugParamSchema } from '../../lib/pagination.js';
import { listCalendarEvents } from './calendar.service.js';
import { getCity, getCityMarket, getMarketOverview, listCities } from './world.service.js';
import { worldClockView } from './world-clock.js';

/**
 * GET /calendar-events: look-ahead in days (an event recurs at most once a year, so 366 covers all) and
 * an optional city filter.
 */
const calendarQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
  city: z.string().min(1).max(64).optional(),
});

const worldRoutes: FastifyPluginAsync = async (app) => {
  app.get('/cities', async () => listCities(app.prisma, app.gameParams));

  app.get('/cities/:slug', async (request) => {
    const { slug } = slugParamSchema.parse(request.params);
    return getCity(app.prisma, app.gameParams, slug);
  });

  app.get('/cities/:slug/market', { config: { etag: true } }, async (request) => {
    const { slug } = slugParamSchema.parse(request.params);
    return getCityMarket(app.prisma, app.gameParams, slug);
  });

  app.get('/market/overview', async () => getMarketOverview(app.prisma, app.gameParams));

  app.get('/calendar-events', { config: { etag: true } }, async (request) => {
    const { days, city } = calendarQuerySchema.parse(request.query);
    return listCalendarEvents(app.prisma, app.gameParams, app.world, days, city);
  });

  app.get('/world/clock', async () => worldClockView(app.prisma, app.gameParams, app.world, Date.now()));
};

export default worldRoutes;
