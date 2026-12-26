import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { idParamSchema, paginationSchema } from '../../lib/pagination.js';
import { serialize } from '../../lib/serialize.js';
import { idempotencyKey, runCommand } from '../command/command-log.js';
import { setJournalContext } from '../journal/context.js';
import { currentTick } from '../world/world-clock.js';
import { getClan, listClans, listOwnClanInvites } from './clans.service.js';
import { castVote, getBallotView, openNoConfidence, resign } from './election.service.js';

/** A vote: a candidate in an election, yes/no in a no-confidence vote (exactly one of both). */
const voteSchema = z.union([
  z.object({ candidateId: z.string().min(1).max(64) }).strict(),
  z.object({ approve: z.boolean() }).strict(),
]);

const clanRoutes: FastifyPluginAsync = async (app) => {
  app.get('/clans', { config: { rateClass: 'lists', etag: true } }, async (request) =>
    listClans(app.prisma, app.tickCache, paginationSchema.parse(request.query)),
  );

  app.get('/clans/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return getClan(app.prisma, app.world.clock, id, request.user.pid);
  });

  app.get('/clan-invites', async (request) => listOwnClanInvites(app.prisma, request.user.pid));

  // Election of a new godfather and no-confidence vote (F-CLN-08/09, T-309).
  app.get('/clans/:id/ballot', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return serialize(await getBallotView(app.prisma, app.world.clock, id, request.user.pid));
  });

  /** Runs a clan action as a player move (tick lock, journal context, idempotency). */
  const clanCommand = async (
    request: FastifyRequest,
    reply: FastifyReply,
    command: string,
    run: (tx: Prisma.TransactionClient, clanId: string, tick: number) => Promise<unknown>,
  ) => {
    const { id } = idParamSchema.parse(request.params);
    const result = await runCommand(
      app.prisma,
      {
        playerId: request.user.pid,
        command,
        key: idempotencyKey(request.headers),
        body: request.body ?? null,
      },
      async (tx) => {
        const tick = await currentTick(tx);
        await setJournalContext(tx, { tick, actor: { type: 'PLAYER', playerId: request.user.pid } });
        return { statusCode: 200, body: serialize(await run(tx, id, tick)) };
      },
    );
    return reply.status(result.statusCode).send(result.body);
  };

  app.post('/clans/:id/ballot/vote', { config: { rateClass: 'clan' } }, async (request, reply) => {
    const vote = voteSchema.parse(request.body);
    return clanCommand(request, reply, 'POST /clans/:id/ballot/vote', (tx, clanId) =>
      castVote(tx, clanId, request.user.pid, vote),
    );
  });

  app.post('/clans/:id/no-confidence', { config: { rateClass: 'clan' } }, async (request, reply) =>
    clanCommand(request, reply, 'POST /clans/:id/no-confidence', (tx, clanId, tick) =>
      openNoConfidence(tx, app.gameParams, clanId, request.user.pid, tick),
    ),
  );

  app.post('/clans/:id/resign', { config: { rateClass: 'clan' } }, async (request, reply) =>
    clanCommand(request, reply, 'POST /clans/:id/resign', (tx, clanId, tick) =>
      resign(tx, app.gameParams, clanId, request.user.pid, tick),
    ),
  );
};

export default clanRoutes;
