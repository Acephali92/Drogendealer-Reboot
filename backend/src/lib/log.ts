import type { FastifyRequest } from 'fastify';

/**
 * Request log without client addresses (Agent 1, 2026-12-24; ADR-015 data minimisation). Fastify's default
 * serializer writes `remoteAddress` and `remotePort` into every request line. The logs do not need them:
 * security cases use the time-limited IP storage of T-605. Logs still contain player ids and are kept at
 * most 7 days (T-602).
 */
export const logSerializers = {
  req(request: FastifyRequest) {
    return {
      method: request.method,
      url: request.url,
      host: request.host,
    };
  },
};
