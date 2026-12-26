/**
 * Rate limit rules per action class (T-804, TD-035). Operating configuration, not game values
 * (ADR-026 point 3): the limits come from the environment, never from parameters.toml.
 *
 * The values below are DEVELOPMENT DEFAULTS. The repository is visible and the thresholds are not public
 * (ADR-026 point 7): production sets its own values via `RATE_LIMIT_<CLASS>_ACCOUNT` and
 * `RATE_LIMIT_<CLASS>_IP` (format `<count>/<window>`, e.g. `30/1m`, `120/90s`).
 */
export const RATE_CLASSES = [
  'auth',
  'account',
  'trade',
  'travel',
  'finance',
  'clan',
  'lists',
  'read',
] as const;
export type RateClass = (typeof RATE_CLASSES)[number];
/** `none` exempts a route (health check). */
export type RouteRateClass = RateClass | 'none';

export interface RateRule {
  readonly limit: number;
  readonly windowMs: number;
}

/** Per class: a limit per account (logged-in requests) and per IP (always). */
export interface RateClassRules {
  readonly account: RateRule | null;
  readonly ip: RateRule;
}

export type RateLimitConfig = Readonly<Record<RateClass, RateClassRules>>;

const UNIT_MS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000 } as const;

/** Parses `<count>/<number><ms|s|m|h>`; null if the text is not valid. */
export function parseRateRule(text: string): RateRule | null {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*(ms|s|m|h)\s*$/.exec(text);
  if (!m) return null;
  const limit = Number(m[1]);
  const windowMs = Number(m[2]) * UNIT_MS[m[3] as keyof typeof UNIT_MS];
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    return null;
  }
  return { limit, windowMs };
}

const MINUTE = 60_000;
/** IP limits stay generous (many people share one IP: mobile networks, universities). */
const IP_FACTOR = 5;
const perMinute = (limit: number): RateRule => ({ limit, windowMs: MINUTE });

/** Development defaults per account; the IP limit is IP_FACTOR times that. */
const DEFAULT_ACCOUNT: Record<Exclude<RateClass, 'auth' | 'account'>, number> = {
  trade: 60,
  travel: 30,
  finance: 20,
  /** Clan actions such as votes, no-confidence vote, resignation (T-309). */
  clan: 20,
  lists: 60,
  read: 240,
};

/**
 * Resolves the rules from the environment. `auth` has no account scope (no token yet): its IP limit
 * defaults to AUTH_RATE_LIMIT_MAX per minute; `account` (export, deletion) to ACCOUNT_RATE_LIMIT_MAX
 * per minute and account. Returns the problems instead of throwing, for loadEnv's error list.
 */
export function resolveRateLimits(
  source: Readonly<Record<string, string | undefined>>,
  defaults: { authPerMinute: number; accountPerMinute: number },
): { config: RateLimitConfig; problems: string[] } {
  const problems: string[] = [];
  const rule = (name: string, fallback: RateRule): RateRule => {
    const text = source[name];
    if (text === undefined || text === '') return fallback;
    const parsed = parseRateRule(text);
    if (!parsed) problems.push(`${name}: expected <count>/<window>, e.g. 30/1m (got "${text}")`);
    return parsed ?? fallback;
  };
  const entries = RATE_CLASSES.map((c): [RateClass, RateClassRules] => {
    const env = `RATE_LIMIT_${c.toUpperCase()}`;
    if (c === 'auth') return [c, { account: null, ip: rule(`${env}_IP`, perMinute(defaults.authPerMinute)) }];
    const perAccount = c === 'account' ? defaults.accountPerMinute : DEFAULT_ACCOUNT[c];
    const account = rule(`${env}_ACCOUNT`, perMinute(perAccount));
    return [c, { account, ip: rule(`${env}_IP`, perMinute(perAccount * IP_FACTOR)) }];
  });
  return { config: Object.fromEntries(entries) as Record<RateClass, RateClassRules>, problems };
}
