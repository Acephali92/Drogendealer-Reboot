/**
 * Idempotent game commands (C-5, REVIEW G-11, TD-024).
 *
 * A writing endpoint may receive the header `Idempotency-Key` (1–100 printable characters). The first
 * request with a key runs the command and stores status and response in CommandLog, in the SAME
 * transaction as the command's effect. A repeated request with the same key returns the stored response
 * without effect; the same key with a different body is rejected (409 IDEMPOTENCY_KEY_REUSED).
 * Without the header the command simply runs. Failed commands (AppError) are not stored and may be
 * retried with the same key.
 */
import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { serialize } from '../../lib/serialize.js';
import { lockTickShared } from '../world/tick-lock.js';
import { currentTick } from '../world/world-clock.js';

export interface CommandResult {
  readonly statusCode: number;
  readonly body: unknown;
}

const KEY = /^[\x21-\x7e]{1,100}$/;

/** Reads and validates the Idempotency-Key header (undefined if absent). */
export function idempotencyKey(headers: Record<string, string | string[] | undefined>): string | undefined {
  const raw = headers['idempotency-key'];
  if (raw === undefined) return undefined;
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (key === undefined || !KEY.test(key)) {
    throw new AppError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency-Key must be 1–100 printable ASCII characters',
    );
  }
  return key;
}

const hashBody = (body: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(body ?? null), 'utf8')
    .digest('hex');

/**
 * Runs `run` in one transaction and, with a key, stores its result there as well. The transaction takes the
 * tick lock shared before anything else (T-134): player actions never interleave with a tick. Concurrent requests
 * with the same key: the unique index (playerId, idempotencyKey) lets only one commit; the other one
 * returns the stored result.
 */
export async function runCommand(
  prisma: PrismaClient,
  opts: { playerId: string; command: string; key: string | undefined; body: unknown },
  run: (tx: Prisma.TransactionClient) => Promise<CommandResult>,
): Promise<CommandResult> {
  const requestHash = hashBody(opts.body);
  if (opts.key !== undefined) {
    const stored = await replay(prisma, opts.playerId, opts.key, opts.command, requestHash);
    if (stored) return stored;
  }
  try {
    return await prisma.$transaction(async (tx) => {
      // First lock of every player action: never interleaves with a tick (T-134, TD-033).
      await lockTickShared(tx);
      const result = await run(tx);
      if (opts.key !== undefined) {
        await tx.commandLog.create({
          data: {
            playerId: opts.playerId,
            idempotencyKey: opts.key,
            command: opts.command,
            requestHash,
            statusCode: result.statusCode,
            // Plain JSON (bigint → string, Date → ISO), exactly what the client received.
            response: JSON.parse(JSON.stringify(serialize(result.body))) as Prisma.InputJsonValue,
            tick: await currentTick(tx),
          },
        });
      }
      return result;
    });
  } catch (err) {
    // Lost the race against the same key: the effect was rolled back, return the winner's result.
    if (
      opts.key !== undefined &&
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002' &&
      String(err.meta?.target ?? err.message).includes('idempotencyKey')
    ) {
      const stored = await replay(prisma, opts.playerId, opts.key, opts.command, requestHash);
      if (stored) return stored;
    }
    throw err;
  }
}

async function replay(
  prisma: PrismaClient,
  playerId: string,
  key: string,
  command: string,
  requestHash: string,
): Promise<CommandResult | null> {
  const row = await prisma.commandLog.findUnique({
    where: { playerId_idempotencyKey: { playerId, idempotencyKey: key } },
  });
  if (!row) return null;
  if (row.command !== command || row.requestHash !== requestHash) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used for another request',
    );
  }
  return { statusCode: row.statusCode, body: row.response };
}
