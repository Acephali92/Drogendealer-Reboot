import 'dotenv/config';
import { z } from 'zod';
import { resolveRateLimits, type RateLimitConfig } from '../lib/rate-limit/config.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  CORS_ORIGIN: z.string().default('*'),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  /** Requests per minute for account export and deletion. */
  ACCOUNT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  /** Path to parameters.toml; default: <repo>/docs/game-design/parameters.toml. */
  GAME_PARAMETERS_PATH: z.string().min(1).optional(),
  /** Folder with the real-world datasets (T-128, info only); default: <repo>/data/real-world. */
  REAL_WORLD_DATA_DIR: z.string().min(1).optional(),
  /**
   * Start of tick 0 (ISO date-time). Fixes the world clock for the lifetime of the world (ADR-016):
   * it is stored in the table World and must never change. Required in production.
   */
  WORLD_EPOCH: z.iso.datetime({ offset: true }).optional(),
  /** Secret server seed of all random decisions (F-GLB-01). Required in production, never in the repo. */
  GAME_SEED: z.string().min(32, 'GAME_SEED must be at least 32 characters long').optional(),
  /**
   * Secret key of the HMAC fingerprints of IP and User-Agent (T-605, ADR-015): kept 30 days to spot
   * multiple accounts. Required in production, never in the repo or the database. Never change it: older
   * hashes would no longer match and the detection of multiple accounts would break off.
   */
  FINGERPRINT_SECRET: z.string().min(32, 'FINGERPRINT_SECRET must be at least 32 characters long').optional(),
  /** Runs the tick job inside this process (TD-023); tests switch it off and call processTick directly. */
  TICK_SCHEDULER: z.enum(['on', 'off']).default('on'),
  /**
   * Development tools such as POST /dev/ticks (time-lapse, TD-028). Never in production: the server
   * refuses to start with NODE_ENV=production and DEV_TOOLS=on.
   */
  DEV_TOOLS: z.enum(['on', 'off']).default('off'),
  /**
   * Rate limiting per action class, account and IP (T-804, TD-035). Never off in production. The rules
   * themselves come from RATE_LIMIT_<CLASS>_ACCOUNT / _IP (src/lib/rate-limit/config.ts).
   */
  RATE_LIMIT: z.enum(['on', 'off']).default('on'),
  /** Upper bound of keys (accounts + IPs) the in-memory store keeps; the least recently used go first. */
  RATE_LIMIT_MAX_KEYS: z.coerce.number().int().positive().default(100_000),
});

/** Fixed development values; production refuses to start without real ones (TD-023). */
export const DEV_WORLD_EPOCH = '2026-01-01T00:00:00.000Z';
export const DEV_GAME_SEED = 'dev-seed-not-secret-do-not-use-in-production';
export const DEV_FINGERPRINT_SECRET = 'dev-fingerprint-secret-not-secret-do-not-use';

/** Placeholder of backend/.env.example; a copied .env must never reach production (T-111). */
export const JWT_SECRET_PLACEHOLDER = 'change-me-to-a-long-random-secret-at-least-32-chars';
/**
 * Fewest distinct characters of a production JWT_SECRET. Catches "xxxx…" or "abab…"; a random
 * `openssl rand -hex 32` (64 hex digits) falls below 10 with a chance of about 1e-12, below 16 in about
 * every fourth draw, hence not 16.
 */
const JWT_SECRET_MIN_DISTINCT = 10;

/** True for the .env.example placeholder, any "change-me" text or a secret with too few distinct characters. */
export function isWeakJwtSecret(secret: string): boolean {
  return (
    secret === JWT_SECRET_PLACEHOLDER ||
    secret.toLowerCase().includes('change-me') ||
    new Set(secret).size < JWT_SECRET_MIN_DISTINCT
  );
}

export type Env = Omit<z.infer<typeof envSchema>, 'WORLD_EPOCH' | 'GAME_SEED' | 'FINGERPRINT_SECRET'> & {
  WORLD_EPOCH: string;
  GAME_SEED: string;
  FINGERPRINT_SECRET: string;
  /** Names of world settings that fell back to development defaults (logged as warnings). */
  devDefaults: readonly ('WORLD_EPOCH' | 'GAME_SEED' | 'FINGERPRINT_SECRET')[];
  /** Rate limit rules per action class (resolved from RATE_LIMIT_<CLASS>_* and the defaults). */
  rateLimits: RateLimitConfig;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  const { WORLD_EPOCH, GAME_SEED, FINGERPRINT_SECRET, ...rest } = parsed.data;
  const rate = resolveRateLimits(source, {
    authPerMinute: rest.AUTH_RATE_LIMIT_MAX,
    accountPerMinute: rest.ACCOUNT_RATE_LIMIT_MAX,
  });
  if (rate.problems.length > 0) {
    throw new Error(`Invalid environment configuration:\n${rate.problems.map((m) => `  ${m}`).join('\n')}`);
  }
  if (rest.NODE_ENV === 'production') {
    const problems = [
      WORLD_EPOCH ? null : 'WORLD_EPOCH: required in production',
      GAME_SEED ? null : 'GAME_SEED: required in production',
      FINGERPRINT_SECRET ? null : 'FINGERPRINT_SECRET: required in production',
      rest.DEV_TOOLS === 'on' ? 'DEV_TOOLS: must be off in production' : null,
      rest.RATE_LIMIT === 'off' ? 'RATE_LIMIT: must be on in production' : null,
      isWeakJwtSecret(rest.JWT_SECRET) ? 'JWT_SECRET: placeholder or weak secret in production' : null,
    ].filter(Boolean);
    if (problems.length > 0) {
      throw new Error(`Invalid environment configuration:\n${problems.map((m) => `  ${m}`).join('\n')}`);
    }
  }
  const devDefaults: ('WORLD_EPOCH' | 'GAME_SEED' | 'FINGERPRINT_SECRET')[] = [];
  if (!WORLD_EPOCH) devDefaults.push('WORLD_EPOCH');
  if (!GAME_SEED) devDefaults.push('GAME_SEED');
  if (!FINGERPRINT_SECRET) devDefaults.push('FINGERPRINT_SECRET');
  return {
    ...rest,
    WORLD_EPOCH: WORLD_EPOCH ?? DEV_WORLD_EPOCH,
    GAME_SEED: GAME_SEED ?? DEV_GAME_SEED,
    FINGERPRINT_SECRET: FINGERPRINT_SECRET ?? DEV_FINGERPRINT_SECRET,
    devDefaults,
    rateLimits: rate.config,
  };
}

/** Parses CORS_ORIGIN ("*" or comma-separated list) into a value accepted by @fastify/cors. */
export function corsOrigins(value: string): true | string[] {
  if (value.trim() === '*') return true;
  return value
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}
