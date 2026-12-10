import type { FastifyPluginAsync } from 'fastify';
import { slugParamSchema } from '../../lib/pagination.js';
import { getCity, getCityMarket, getMarketOverview, listCities } from './world.service.js';
import { worldClockView } from './world-clock.js';

const worldRoutes: FastifyPluginAsync = async (app) => {
  app.get('/cities', async () => listCities(app.prisma, app.gameParams));

  app.get('/cities/:slug', async (request) => {
    const { slug } = slugParamSchema.parse(request.params);
    return getCity(app.prisma, app.gameParams, slug);
  });

  app.get('/cities/:slug/market', async (request) => {
    const { slug } = slugParamSchema.parse(request.params);
    return getCityMarket(app.prisma, app.gameParams, slug);
  });

  app.get('/market/overview', async () => getMarketOverview(app.prisma, app.gameParams));

  app.get('/world/clock', async () => worldClockView(app.prisma, app.gameParams, app.world, Date.now()));
};

export default worldRoutes;
