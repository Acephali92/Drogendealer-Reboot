import type { FastifyPluginAsync } from 'fastify';
import { notFound } from '../../lib/errors.js';
import { slugParamSchema } from '../../lib/pagination.js';
import { cityFacts } from './real-world.js';

/** Real-world facts of a city, information only (ADR-025, T-128). */
const realWorldRoutes: FastifyPluginAsync = async (app) => {
  app.get('/cities/:slug/facts', async (request) => {
    const { slug } = slugParamSchema.parse(request.params);
    const facts = cityFacts(app.realWorld, app.gameParams, slug);
    if (!facts) throw notFound('CITY_NOT_FOUND', `City '${slug}' does not exist`);
    return facts;
  });
};

export default realWorldRoutes;
