/**
 * Election of a new godfather and no-confidence vote (F-CLN-08/09, ADR-018, T-309, TD-038).
 *
 * Every function runs inside the caller's transaction with a journal context (TD-022): player actions
 * through runCommand, the end of ballots and the inactivity check in the tick job (actor SYSTEM). The
 * database enforces the rest (docs/database/proposals/T-309.md): vote checks, one open ballot per kind,
 * the winner is place 1 of `clan_election_standing`, locks during an election, append-only journals.
 *
 * Triggers available today (Agent 1, cut of T-309): account deletion of the godfather, resignation,
 * no-confidence vote, inactivity. Leaving and expelling (T-402) call `startElection` the same way.
 */
import type { ClanBallotTrigger, ClanMembershipChange, ClanRole, Prisma, PrismaClient } from '@prisma/client';
import {
  electionCandidates,
  electionResult,
  electionVoters,
  rankAtLeast,
  tickStartMs,
  type ClanMemberInfo,
  type GameParameters,
  type TickClock,
} from '../../domain/index.js';
import { AppError, notFound } from '../../lib/errors.js';

type Tx = Prisma.TransactionClient;

interface Member {
  playerId: string;
  role: ClanRole;
  joinedTick: number;
}

const CLAN_LINK = '/clan';

/**
 * Serialises clan actions within a clan (DB review T-309): two concurrent starts, e.g. resignation and account
 * deletion of the godfather, would otherwise collide on ClanBallot_one_open_per_kind (23505 → 500). Taken first
 * in every entry point; repeated in the same transaction it is a no-op. The tick step holds the tick lock
 * exclusively and needs no row lock.
 */
async function lockClan(tx: Tx, clanId: string) {
  await tx.$executeRaw`SELECT 1 FROM "Clan" WHERE "id" = ${clanId} FOR UPDATE`;
}

async function clanMembers(tx: Tx, clanId: string): Promise<Member[]> {
  return tx.clanMember.findMany({
    where: { clanId },
    select: { playerId: true, role: true, joinedTick: true },
    orderBy: { playerId: 'asc' },
  });
}

const info = (m: Member, tick: number, excludedId?: string): ClanMemberInfo => ({
  id: m.playerId,
  rank: m.role,
  tenure: Math.max(0, tick - m.joinedTick),
  excluded: m.playerId === excludedId,
});

/** One row of the membership journal (FOUNDED, JOINED, LEFT, KICKED, ROLE_CHANGED, DISSOLVED). */
export async function logMembership(
  tx: Tx,
  e: {
    clanId: string;
    playerId: string;
    change: ClanMembershipChange;
    roleBefore?: ClanRole | null;
    roleAfter?: ClanRole | null;
    ballotId?: string | null;
    reason?: string;
  },
) {
  await tx.clanMembershipEvent.create({ data: e });
}

/** Changes a member's rank and journals it (ROLE_CHANGED). */
async function changeRole(
  tx: Tx,
  clanId: string,
  m: Member,
  to: ClanRole,
  reason: string,
  ballotId?: string,
) {
  if (m.role === to) return;
  await tx.clanMember.update({ where: { playerId: m.playerId }, data: { role: to } });
  await logMembership(tx, {
    clanId,
    playerId: m.playerId,
    change: 'ROLE_CHANGED',
    roleBefore: m.role,
    roleAfter: to,
    ballotId: ballotId ?? null,
    reason,
  });
}

async function notifyMembers(
  tx: Tx,
  members: readonly Member[],
  title: string,
  body: string,
  data: Record<string, unknown>,
) {
  if (members.length === 0) return;
  await tx.notification.createMany({
    data: members.map((m) => ({
      playerId: m.playerId,
      type: 'CLAN_BALLOT',
      title,
      body,
      data: { link: CLAN_LINK, ...data } as Prisma.InputJsonValue,
    })),
  });
}

export type ElectionStart =
  | { readonly status: 'none' }
  | { readonly status: 'single'; readonly godfatherId: string }
  | { readonly status: 'running' | 'opened'; readonly ballotId: string };

/**
 * F-CLN-08: starts the election of a new godfather. A single member becomes godfather at once; otherwise the
 * candidates (rank ≥ election_candidate_min_rank and ≥ election_candidate_min_tenure_ticks, fallbacks) and
 * the voters (rank ≥ election_voter_min_rank) are fixed now. An open no-confidence vote is cancelled: the
 * godfather is gone, the election replaces it.
 */
export async function startElection(
  tx: Tx,
  params: GameParameters,
  clanId: string,
  tick: number,
  trigger: ClanBallotTrigger,
  opts: { excludedId?: string; openedById?: string; detail?: Record<string, unknown> } = {},
): Promise<ElectionStart> {
  await lockClan(tx, clanId);
  const members = await clanMembers(tx, clanId);
  if (members.length === 0) return { status: 'none' };
  await tx.clanBallot.updateMany({
    where: { clanId, kind: 'NO_CONFIDENCE', status: 'OPEN' },
    data: { status: 'CANCELLED', closedTick: tick, resolution: 'election_started' },
  });
  const running = await tx.clanBallot.findFirst({
    where: { clanId, kind: 'ELECTION', status: 'OPEN' },
    select: { id: true },
  });
  if (running) return { status: 'running', ballotId: running.id };
  if (members.length === 1) {
    const only = members[0]!;
    await changeRole(tx, clanId, only, 'GODFATHER', 'single_member');
    return { status: 'single', godfatherId: only.playerId };
  }

  const infos = members.map((m) => info(m, tick, opts.excludedId));
  const candidates = electionCandidates(params, infos);
  const voters = electionVoters(params, infos);
  const closesTick = tick + params.clans.election_duration_ticks;
  const ballot = await tx.clanBallot.create({
    data: {
      clanId,
      kind: 'ELECTION',
      trigger,
      triggerDetail: (opts.detail ?? undefined) as Prisma.InputJsonValue | undefined,
      openedById: opts.openedById ?? null,
      opensTick: tick,
      closesTick,
    },
    select: { id: true },
  });
  await tx.clanBallotCandidate.createMany({
    data: candidates.map((c) => ({
      ballotId: ballot.id,
      playerId: c.id,
      rankAtOpen: c.rank,
      tenureTicks: c.tenure,
    })),
  });
  if (voters.length > 0) {
    await tx.clanBallotVoter.createMany({
      data: voters.map((v) => ({ ballotId: ballot.id, playerId: v.id, rankAtOpen: v.rank })),
    });
  }
  await notifyMembers(
    tx,
    members,
    'Wahl des Paten',
    'Der Clan wählt einen neuen Paten. Gib deine Stimme ab.',
    {
      clanId,
      ballotId: ballot.id,
      kind: 'ELECTION',
      event: 'started',
      closesTick,
    },
  );
  return { status: 'opened', ballotId: ballot.id };
}

async function memberOf(tx: Tx, clanId: string, playerId: string): Promise<Member> {
  const m = await tx.clanMember.findUnique({
    where: { playerId },
    select: { playerId: true, role: true, joinedTick: true, clanId: true },
  });
  if (!m || m.clanId !== clanId) throw new AppError(403, 'NOT_IN_CLAN', 'You are not a member of this clan');
  return m;
}

/** A vote: `candidateId` in an election, `approve` in a no-confidence vote. It can be changed until the end. */
export async function castVote(
  tx: Tx,
  clanId: string,
  playerId: string,
  vote: { candidateId: string } | { approve: boolean },
) {
  await memberOf(tx, clanId, playerId);
  const kind = 'candidateId' in vote ? 'ELECTION' : 'NO_CONFIDENCE';
  const ballot = await tx.clanBallot.findFirst({
    where: { clanId, kind, status: 'OPEN' },
    select: { id: true },
  });
  if (!ballot) throw notFound('BALLOT_NOT_FOUND', 'No open ballot of this kind');
  const voter = await tx.clanBallotVoter.findUnique({
    where: { ballotId_playerId: { ballotId: ballot.id, playerId } },
  });
  if (!voter) throw new AppError(403, 'NOT_ELIGIBLE', 'You may not vote in this ballot');
  if ('candidateId' in vote) {
    const candidate = await tx.clanBallotCandidate.findUnique({
      where: { ballotId_playerId: { ballotId: ballot.id, playerId: vote.candidateId } },
    });
    const stillMember = await tx.clanMember.findFirst({ where: { clanId, playerId: vote.candidateId } });
    if (!candidate || !stillMember)
      throw new AppError(400, 'INVALID_CANDIDATE', 'Not a candidate of this election');
    await tx.clanBallotVote.create({
      data: { ballotId: ballot.id, voterId: playerId, candidateId: vote.candidateId },
    });
  } else {
    await tx.clanBallotVote.create({
      data: { ballotId: ballot.id, voterId: playerId, approve: vote.approve },
    });
  }
  return { ballotId: ballot.id, vote };
}

/** F-CLN-09: a member from no_confidence_min_rank moves a no-confidence vote (cooldown, quorum at the end). */
export async function openNoConfidence(
  tx: Tx,
  params: GameParameters,
  clanId: string,
  playerId: string,
  tick: number,
) {
  const c = params.clans;
  await lockClan(tx, clanId);
  const me = await memberOf(tx, clanId, playerId);
  if (!rankAtLeast(params, me.role, c.no_confidence_min_rank)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `A no-confidence vote needs rank ${c.no_confidence_min_rank} or higher`,
    );
  }
  // The vote is against the godfather, who has no say in it (n excludes him): he cannot move it himself.
  if (me.role === 'GODFATHER') {
    throw new AppError(403, 'FORBIDDEN', 'The godfather cannot move a no-confidence vote');
  }
  if (await tx.clanBallot.findFirst({ where: { clanId, kind: 'ELECTION', status: 'OPEN' } })) {
    throw new AppError(409, 'CLAN_ELECTION_RUNNING', 'The clan is electing a godfather');
  }
  if (await tx.clanBallot.findFirst({ where: { clanId, kind: 'NO_CONFIDENCE', status: 'OPEN' } })) {
    throw new AppError(409, 'BALLOT_ALREADY_OPEN', 'A no-confidence vote is already running');
  }
  const last = await tx.clanBallot.findFirst({
    // Only decided votes count; one cancelled by an election does not (clans.md F-CLN-09, #166).
    where: { clanId, kind: 'NO_CONFIDENCE', status: 'CLOSED' },
    orderBy: { opensTick: 'desc' },
    select: { opensTick: true },
  });
  if (last && tick - last.opensTick < c.no_confidence_cooldown_ticks) {
    throw new AppError(409, 'NO_CONFIDENCE_COOLDOWN', 'Another no-confidence vote is not possible yet', {
      availableAtTick: last.opensTick + c.no_confidence_cooldown_ticks,
    });
  }
  const members = await clanMembers(tx, clanId);
  const godfather = members.find((m) => m.role === 'GODFATHER');
  if (!godfather) throw new AppError(409, 'NO_GODFATHER', 'The clan has no godfather');
  const voters = electionVoters(
    params,
    members.map((m) => info(m, tick)),
  ).filter((v) => v.id !== godfather.playerId);
  if (voters.length === 0) throw new AppError(409, 'NO_ELIGIBLE_VOTERS', 'Nobody may vote');
  const closesTick = tick + c.no_confidence_duration_ticks;
  const ballot = await tx.clanBallot.create({
    data: {
      clanId,
      kind: 'NO_CONFIDENCE',
      trigger: 'MOTION',
      triggerDetail: { godfatherId: godfather.playerId },
      openedById: playerId,
      opensTick: tick,
      closesTick,
    },
    select: { id: true },
  });
  await tx.clanBallotVoter.createMany({
    data: voters.map((v) => ({ ballotId: ballot.id, playerId: v.id, rankAtOpen: v.rank })),
  });
  await notifyMembers(
    tx,
    members,
    'Misstrauensvotum',
    'Im Clan läuft ein Misstrauensvotum gegen den Paten.',
    {
      clanId,
      ballotId: ballot.id,
      kind: 'NO_CONFIDENCE',
      event: 'started',
      closesTick,
    },
  );
  return { ballotId: ballot.id, closesTick };
}

/** The godfather resigns: becomes CAPO, the election starts (F-CLN-08). Not alone: there is nobody to elect. */
export async function resign(tx: Tx, params: GameParameters, clanId: string, playerId: string, tick: number) {
  await lockClan(tx, clanId);
  const me = await memberOf(tx, clanId, playerId);
  if (me.role !== 'GODFATHER') throw new AppError(403, 'FORBIDDEN', 'Only the godfather can resign');
  if ((await tx.clanMember.count({ where: { clanId } })) === 1) {
    throw new AppError(409, 'LAST_MEMBER', 'The only member of a clan cannot resign');
  }
  await changeRole(tx, clanId, me, 'CAPO', 'resigned');
  return startElection(tx, params, clanId, tick, 'GODFATHER_RESIGNED', { detail: { godfatherId: playerId } });
}

/** Account deletion (ADR-017): the member leaves; an empty clan is dissolved, a missing godfather elected. */
export async function leaveOnDeletion(
  tx: Tx,
  params: GameParameters,
  clanId: string,
  playerId: string,
  tick: number,
  dissolve: (clanId: string) => Promise<void>,
) {
  await lockClan(tx, clanId);
  const me = await tx.clanMember.findUniqueOrThrow({ where: { playerId }, select: { role: true } });
  await logMembership(tx, {
    clanId,
    playerId,
    change: 'LEFT',
    roleBefore: me.role,
    reason: 'account_deleted',
  });
  await tx.clanMember.delete({ where: { playerId } });
  const remaining = await tx.clanMember.count({ where: { clanId } });
  if (remaining === 0) {
    await tx.clanBallot.updateMany({
      where: { clanId, status: 'OPEN' },
      data: { status: 'CANCELLED', closedTick: tick, resolution: 'dissolved' },
    });
    await logMembership(tx, { clanId, playerId, change: 'DISSOLVED', reason: 'last_member_left' });
    await dissolve(clanId);
  } else if (me.role === 'GODFATHER') {
    await startElection(tx, params, clanId, tick, 'GODFATHER_DELETED', { detail: { godfatherId: playerId } });
  }
}

/** Tick job: ends every ballot whose time is up, then checks for inactive godfathers. */
export async function clanBallotStep(tx: Tx, params: GameParameters, tick: number) {
  const due = await tx.$queryRaw<{ id: string; clanId: string; kind: 'ELECTION' | 'NO_CONFIDENCE' }[]>`
    SELECT "id", "clanId", "kind" FROM "ClanBallot"
    WHERE "status" = 'OPEN' AND "closesTick" <= ${tick}
    ORDER BY "closesTick", "id" FOR UPDATE`;
  for (const b of due) {
    if (b.kind === 'ELECTION') await closeElection(tx, params, b.id, b.clanId, tick);
    else await closeNoConfidence(tx, params, b.id, b.clanId, tick);
  }
  await checkInactiveGodfathers(tx, params, tick);
  return { closed: due.length };
}

async function closeElection(tx: Tx, params: GameParameters, ballotId: string, clanId: string, tick: number) {
  const members = await clanMembers(tx, clanId);
  if (members.length === 0) {
    await tx.clanBallot.update({
      where: { id: ballotId },
      data: { status: 'CANCELLED', closedTick: tick, resolution: 'dissolved' },
    });
    return;
  }
  const standing = await tx.$queryRaw<{ playerId: string; votes: number; place: number }[]>`
    SELECT "playerId", "votes", "place" FROM clan_election_standing(${ballotId}) ORDER BY "place"`;
  const votes = new Map(standing.map((s) => [s.playerId, s.votes]));
  const candidates = await tx.clanBallotCandidate.findMany({
    where: { ballotId },
    select: { playerId: true },
  });
  for (const c of candidates) {
    await tx.clanBallotCandidate.update({
      where: { ballotId_playerId: { ballotId, playerId: c.playerId } },
      data: { votesCounted: votes.get(c.playerId) ?? 0, droppedOut: !votes.has(c.playerId) },
    });
  }
  let winnerId: string;
  let resolution: string;
  if (members.length === 1) {
    winnerId = members[0]!.playerId;
    resolution = 'single_member';
  } else if (standing.length === 0) {
    // Every candidate left: candidates are determined anew from the remaining members with the same fallback
    // chain, valid votes count (Agent 2, clans.md §6). Votes can only name candidates fixed at the start
    // (ClanBallotVote_check), and all of them are gone, so no valid vote remains: rank, tenure and id decide.
    winnerId = electionResult(
      params,
      members.map((m) => info(m, tick)),
      {},
    );
    resolution = 'fallback';
  } else {
    winnerId = standing[0]!.playerId;
    const [first, second] = standing;
    resolution =
      first!.votes > 0 && (second === undefined || first!.votes > second.votes) ? 'votes' : 'tiebreak';
  }
  await tx.clanBallot.update({
    where: { id: ballotId },
    data: { status: 'CLOSED', closedTick: tick, winnerId, resolution },
  });
  // A godfather who stood for election and lost becomes CAPO (inactivity election, F-CLN-08); demote first,
  // so the clan never has two godfathers.
  for (const m of members) {
    if (m.role === 'GODFATHER' && m.playerId !== winnerId) {
      await changeRole(tx, clanId, m, 'CAPO', 'lost_election', ballotId);
    }
  }
  const winner = members.find((m) => m.playerId === winnerId)!;
  await changeRole(tx, clanId, winner, 'GODFATHER', 'elected', ballotId);
  await notifyMembers(tx, members, 'Neuer Pate', 'Die Wahl ist entschieden.', {
    clanId,
    ballotId,
    kind: 'ELECTION',
    event: 'ended',
    winnerId,
  });
}

async function closeNoConfidence(
  tx: Tx,
  params: GameParameters,
  ballotId: string,
  clanId: string,
  tick: number,
) {
  const c = params.clans;
  const [r] = await tx.$queryRaw<{ eligible: number; yes: number; needed: number; passed: boolean }[]>`
    SELECT * FROM clan_no_confidence_result(${ballotId}, ${c.no_confidence_quorum_num}::integer, ${c.no_confidence_quorum_den}::integer)`;
  await tx.clanBallot.update({
    where: { id: ballotId },
    data: {
      status: 'CLOSED',
      closedTick: tick,
      eligibleAtEnd: r!.eligible,
      yesVotes: r!.yes,
      neededVotes: r!.needed,
      passed: r!.passed,
      resolution: 'votes',
    },
  });
  const members = await clanMembers(tx, clanId);
  await notifyMembers(
    tx,
    members,
    'Misstrauensvotum beendet',
    r!.passed ? 'Das Misstrauensvotum ist angenommen.' : 'Das Misstrauensvotum ist abgelehnt.',
    { clanId, ballotId, kind: 'NO_CONFIDENCE', event: 'ended', passed: r!.passed },
  );
  if (!r!.passed) return;
  const godfather = members.find((m) => m.role === 'GODFATHER');
  if (!godfather) return;
  await changeRole(tx, clanId, godfather, 'CAPO', 'no_confidence', ballotId);
  await startElection(tx, params, clanId, tick, 'NO_CONFIDENCE_PASSED', {
    excludedId: godfather.playerId,
    detail: { godfatherId: godfather.playerId, noConfidenceBallotId: ballotId },
  });
}

/**
 * F-CLN-08: a godfather for whom max(last authenticated request, start of office) lies before the start of tick
 * t − inactive_pate_ticks triggers an election (`lastSeenAt`, viewing counts; the start of office gives a freshly
 * elected godfather a grace period, #166) – `pateInactive` of the domain, measured via WorldTick.startedAt so
 * that gaps in the tick job do not count (DB review T-309).
 * At most one election per absence: none if an inactivity election for him started after that point.
 * He keeps the rank GODFATHER until the result and is eligible; if he loses he becomes CAPO (closeElection).
 */
async function checkInactiveGodfathers(tx: Tx, params: GameParameters, tick: number) {
  const thresholdTick = tick - params.clans.inactive_pate_ticks;
  if (thresholdTick < 1) return;
  const rows = await tx.$queryRaw<
    { clanId: string; playerId: string; lastSeenAt: Date | null; thresholdAt: Date }[]
  >`
    WITH t AS (SELECT max("startedAt") AS at FROM "WorldTick" WHERE "tick" <= ${thresholdTick})
    SELECT m."clanId", m."playerId", p."lastSeenAt", t.at AS "thresholdAt"
    FROM "ClanMember" m
    JOIN "Player" p ON p."id" = m."playerId"
    JOIN "Clan" c ON c."id" = m."clanId" AND c."dissolvedAt" IS NULL
    CROSS JOIN t
    -- max(last request, start of office): grace period for a freshly elected godfather (#166).
    -- GREATEST ignores NULL: never seen → start of office.
    CROSS JOIN LATERAL (SELECT GREATEST(
            p."lastSeenAt",
            COALESCE(
              (SELECT max(e."createdAt") FROM "ClanMembershipEvent" e
               WHERE e."clanId" = m."clanId" AND e."playerId" = m."playerId" AND e."roleAfter" = 'GODFATHER'),
              m."joinedAt")) AS at) seen
    WHERE m."role" = 'GODFATHER' AND t.at IS NOT NULL
      AND (SELECT count(*) FROM "ClanMember" o WHERE o."clanId" = m."clanId") > 1
      AND NOT EXISTS (SELECT 1 FROM "ClanBallot" b WHERE b."clanId" = m."clanId" AND b."kind" = 'ELECTION' AND b."status" = 'OPEN')
      AND seen.at < t.at
      AND NOT EXISTS (SELECT 1 FROM "ClanBallot" b
                      WHERE b."clanId" = m."clanId" AND b."trigger" = 'GODFATHER_INACTIVE'
                        AND b."triggerDetail"->>'godfatherId' = m."playerId" AND b."createdAt" > seen.at)
    ORDER BY m."clanId"`;
  for (const g of rows) {
    await startElection(tx, params, g.clanId, tick, 'GODFATHER_INACTIVE', {
      detail: {
        godfatherId: g.playerId,
        lastSeenAt: g.lastSeenAt?.toISOString() ?? null,
        thresholdTick,
      },
    });
  }
}

/**
 * GET /clans/:id/ballot (members only): the open ballot with candidates, the own entitlement and vote, and the
 * result of the last closed one. Interim tallies are not shown (only after the end, `votesCounted`).
 */
export async function getBallotView(
  prisma: PrismaClient,
  clock: TickClock,
  clanId: string,
  viewerId: string,
) {
  const clan = await prisma.clan.findUnique({ where: { id: clanId }, select: { dissolvedAt: true } });
  if (!clan || clan.dissolvedAt) throw notFound('CLAN_NOT_FOUND', 'Clan does not exist');
  const member = await prisma.clanMember.findFirst({ where: { clanId, playerId: viewerId } });
  if (!member) throw new AppError(403, 'NOT_IN_CLAN', 'You are not a member of this clan');

  const playerView = { select: { id: true, name: true } } as const;
  const open = await prisma.clanBallot.findFirst({
    where: { clanId, status: 'OPEN' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      kind: true,
      trigger: true,
      opensTick: true,
      closesTick: true,
      candidates: {
        select: { rankAtOpen: true, tenureTicks: true, player: playerView },
        orderBy: { playerId: 'asc' },
      },
      voters: { where: { playerId: viewerId }, select: { playerId: true } },
      votes: {
        where: { voterId: viewerId },
        orderBy: { seq: 'desc' },
        take: 1,
        select: { candidateId: true, approve: true },
      },
    },
  });
  const last = await prisma.clanBallot.findFirst({
    where: { clanId, status: 'CLOSED' },
    orderBy: { closedTick: 'desc' },
    select: {
      id: true,
      kind: true,
      closedTick: true,
      resolution: true,
      winner: playerView,
      eligibleAtEnd: true,
      yesVotes: true,
      neededVotes: true,
      passed: true,
      candidates: {
        select: { votesCounted: true, droppedOut: true, player: playerView },
        orderBy: [{ votesCounted: 'desc' }, { playerId: 'asc' }],
      },
    },
  });
  return {
    ballot: open && {
      id: open.id,
      kind: open.kind,
      trigger: open.trigger,
      opensTick: open.opensTick,
      closesTick: open.closesTick,
      closesAt: new Date(tickStartMs(clock, open.closesTick)).toISOString(),
      candidates: open.candidates.map((c) => ({
        player: c.player,
        rank: c.rankAtOpen,
        tenureTicks: c.tenureTicks,
      })),
      eligible: open.voters.length > 0,
      myVote: open.votes[0]
        ? open.kind === 'ELECTION'
          ? { candidateId: open.votes[0].candidateId }
          : { approve: open.votes[0].approve }
        : null,
    },
    last: last && {
      id: last.id,
      kind: last.kind,
      closedTick: last.closedTick,
      resolution: last.resolution,
      ...(last.kind === 'ELECTION'
        ? {
            winner: last.winner,
            results: last.candidates.map((c) => ({
              player: c.player,
              votes: c.votesCounted,
              droppedOut: c.droppedOut,
            })),
          }
        : {
            eligible: last.eligibleAtEnd,
            yes: last.yesVotes,
            needed: last.neededVotes,
            passed: last.passed,
          }),
    },
  };
}
