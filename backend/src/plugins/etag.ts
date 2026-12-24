/**
 * ETag for answers that change at most per tick or per trade (T-804, TD-035). Routes opt in with
 * `config: { etag: true }`. The tag is a hash of the serialized body, so it changes exactly when the
 * answer does; `If-None-Match` with the same tag gives 304 without a body.
 *
 * `Cache-Control: private, no-cache` lets the browser keep the answer but revalidate every time; shared
 * caches must not store it (answers contain `me` and are personal).
 */
import { createHash } from 'node:crypto';
import fp from 'fastify-plugin';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Answer with a weak ETag and honour If-None-Match (T-804). */
    etag?: boolean;
  }
}

export default fp(
  async (app) => {
    app.addHook('onSend', async (request, reply, payload) => {
      if (!request.routeOptions.config?.etag || reply.statusCode !== 200 || typeof payload !== 'string') {
        return payload;
      }
      const tag = `W/"${createHash('sha1').update(payload).digest('base64url')}"`;
      reply.header('etag', tag).header('cache-control', 'private, no-cache');
      const match = request.headers['if-none-match'];
      if (match && match.split(',').some((t) => t.trim() === tag || t.trim() === '*')) {
        reply.code(304);
        return '';
      }
      return payload;
    });
  },
  { name: 'etag' },
);
