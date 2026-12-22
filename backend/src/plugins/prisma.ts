import fp from 'fastify-plugin';
import { PrismaClient } from '@prisma/client';

declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
  }
}

export interface PrismaPluginOptions {
  databaseUrl: string;
}

/**
 * The connection URL with `-c timezone=UTC` appended to the libpq `options` parameter (T-134, TD-032):
 * every session of the pool runs in UTC, whatever the server default is. Existing options are kept; a
 * later `-c timezone` wins, so UTC overrides one given in DATABASE_URL.
 */
export function withUtcSession(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  const existing = url.searchParams.get('options');
  url.searchParams.delete('options');
  const options = existing ? `${existing} -c timezone=UTC` : '-c timezone=UTC';
  const rest = url.searchParams.toString();
  url.search = `${rest ? `${rest}&` : ''}options=${encodeURIComponent(options)}`;
  return url.toString();
}

export default fp<PrismaPluginOptions>(
  async (app, opts) => {
    const prisma = new PrismaClient({ datasources: { db: { url: withUtcSession(opts.databaseUrl) } } });
    await prisma.$connect();
    app.decorate('prisma', prisma);
    app.addHook('onClose', async () => {
      await prisma.$disconnect();
    });
  },
  { name: 'prisma' },
);
