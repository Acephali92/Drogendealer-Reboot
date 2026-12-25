/**
 * Hourly retention jobs (T-605, ADR-015/ADR-026, TD-037). Each run is idempotent and only deletes what is
 * past its deadline, so a late or double run is harmless; deadlines hold within one interval:
 * - purge_network_data(): IP/User-Agent in plain text after 7 days, their HMACs after 30 days, refresh
 *   tokens expired for more than 30 days;
 * - purge_command_log(): CommandLog (timestamps of moves, idempotency keys) after 7 days.
 * T-805 adds purge_behaviour_data() here. The log gets the counts only, never data.
 */
import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';

export const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

export interface MaintenanceResult {
  plainCleared: number;
  hashesCleared: number;
  tokensDeleted: number;
  commandsDeleted: number;
}

/** One run of all retention jobs; `nowMs` only for tests (the database clock is the default). */
export async function runMaintenance(prisma: PrismaClient, nowMs?: number): Promise<MaintenanceResult> {
  const at = nowMs === undefined ? null : new Date(nowMs);
  const [network] = await prisma.$queryRaw<
    { plainCleared: number; hashesCleared: number; tokensDeleted: number }[]
  >`SELECT * FROM purge_network_data(COALESCE(${at}::timestamp, now() AT TIME ZONE 'UTC'))`;
  const [commands] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT purge_command_log(COALESCE(${at}::timestamp, now() AT TIME ZONE 'UTC')) AS "n"`;
  return { ...network!, commandsDeleted: commands!.n };
}

/** Runs the jobs at start and then every interval; stop() ends the timer. */
export function startMaintenance(
  prisma: PrismaClient,
  log: FastifyBaseLogger,
  intervalMs = MAINTENANCE_INTERVAL_MS,
): { stop: () => void } {
  const run = () =>
    runMaintenance(prisma).then(
      (r) => log.info(r, 'Retention jobs done'),
      (err: unknown) => log.error({ err }, 'Retention jobs failed'),
    );
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
