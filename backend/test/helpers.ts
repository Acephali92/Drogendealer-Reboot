import 'dotenv/config';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

export async function createTestApp(overrides: Record<string, string> = {}): Promise<FastifyInstance> {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: 'test-secret-that-is-definitely-longer-than-32-characters',
    TICK_SCHEDULER: 'off',
    AUTH_RATE_LIMIT_MAX: '1000',
    ACCOUNT_RATE_LIMIT_MAX: '1000',
    // Rate limits off for ordinary tests (all requests come from one IP); test/rate-limit.test.ts turns
    // them on with small limits (T-804).
    RATE_LIMIT: 'off',
    ...overrides,
  });
  const app = await buildApp(env);
  await app.ready();
  return app;
}

/** World tables that survive truncateAll: the world, its parameter versions and tick 0 (TD-023). */
const WORLD_TABLES = ['_prisma_migrations', 'World', 'ParameterSet', 'WorldTick'];

/**
 * Removes all rows from every application table and every processed tick. Keeps the schema, the world
 * (epoch, seed fingerprint), the parameter versions and tick 0 (world creation).
 */
export async function truncateAll(app: FastifyInstance): Promise<void> {
  // Lists cached per tick (T-804) would otherwise outlive the rows they were computed from.
  app.tickCache.clear();
  const tables = await app.prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const list = tables
    .filter((t) => !WORLD_TABLES.includes(t.tablename))
    .map((t) => `"public"."${t.tablename}"`)
    .join(', ');
  // Journals refuse TRUNCATE and WorldTick refuses DELETE unless app.allow_truncate is set (G-3c);
  // transaction-local, same connection.
  await app.prisma.$transaction([
    app.prisma.$executeRaw`SELECT set_config('app.allow_truncate', 'on', true)`,
    app.prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`),
    app.prisma.$executeRaw`DELETE FROM "WorldTick" WHERE "tick" > 0`,
  ]);
}

export const validUser = {
  email: 'Dealer@Example.com',
  username: 'TonyM',
  password: 'super-secret-pw',
  ageConfirmed: true,
};

export async function register(app: FastifyInstance, body: Record<string, unknown> = validUser) {
  return app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: body });
}
