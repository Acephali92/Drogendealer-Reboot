import { Prisma } from '@prisma/client';

/**
 * A float8 SQL value that arrives bit-exactly in PostgreSQL (TD-023).
 *
 * Prisma 6 sends JavaScript numbers as query parameters with only about 16 significant digits, so
 * e.g. 10477.376814272295 is stored as 10477.37681427229. For deterministic game state (stock, noise,
 * heat) every tick would drift away from the pure rule functions (verify.py, simulation). JavaScript's
 * number-to-string conversion yields the shortest text that round-trips exactly; PostgreSQL parses it
 * back to the same double. Reading float8 through Prisma is exact.
 */
export function exactFloat(value: number): Prisma.Sql {
  if (!Number.isFinite(value)) throw new RangeError(`not a finite float: ${value}`);
  return Prisma.sql`${String(value)}::float8`;
}
