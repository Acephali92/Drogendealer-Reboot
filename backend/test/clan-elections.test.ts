/**
 * T-309: election of a new godfather and no-confidence vote (F-CLN-08/09). The DB rules themselves
 * (locks, vote checks, close integrity) are covered by docs/database/proposals/t309-selftest.sql; here the
 * service, the tick step and the API. Expected values come from the parameters and the domain functions.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { noConfidenceNeeded } from '../src/domain/index.js';
import { clanBallotStep, startElection } from '../src/modules/clans/election.service.js';
import { processTick } from '../src/modules/world/world-clock.js';
import { auth, createClan, createUser, inJournal, startTick, TEST_PASSWORD } from './fixtures.js';
import { createTestApp, truncateAll } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await truncateAll(app);
});

type User = Awaited<ReturnType<typeof createUser>>;

const api = (method: 'GET' | 'POST', url: string, token: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/v1${url}`, headers: auth(token), ...(payload ? { payload } : {}) });

/** Godfather G, capos C1/C2, soldiers S1/S2, associate A; all members since tick 0. */
async function demoClan(tag = 'KIO') {
  const [g, c1, c2, s1, s2, a] = await Promise.all(Array.from({ length: 6 }, () => createUser(app)));
  const clan = await createClan(app, tag, [
    { playerId: g!.playerId, role: 'GODFATHER' },
    { playerId: c1!.playerId, role: 'CAPO' },
    { playerId: c2!.playerId, role: 'CAPO' },
    { playerId: s1!.playerId, role: 'SOLDIER' },
    { playerId: s2!.playerId, role: 'SOLDIER' },
    { playerId: a!.playerId, role: 'ASSOCIATE' },
  ]);
  return { clan, g: g!, c1: c1!, c2: c2!, s1: s1!, s2: s2!, a: a! };
}

const roleOf = async (playerId: string) =>
  (await app.prisma.clanMember.findUnique({ where: { playerId }, select: { role: true } }))?.role;

const openBallot = (clanId: string, kind: 'ELECTION' | 'NO_CONFIDENCE') =>
  app.prisma.clanBallot.findFirst({
    where: { clanId, kind, status: 'OPEN' },
    include: { candidates: true, voters: true },
  });

/** Account deletion of the request account; the route mirrors DELETE /account (ADR-017). */
async function deleteVia(u: User) {
  const res = await app.inject({
    method: 'DELETE',
    url: '/api/v1/players/me',
    headers: auth(u.token),
    payload: { password: TEST_PASSWORD },
  });
  expect(res.statusCode).toBe(204);
}

describe('election after the godfather deletes his account (F-CLN-08)', () => {
  it('opens with candidates ≥ CAPO with enough tenure, voters ≥ SOLDIER; votes count; the tick job ends it', async () => {
    const p = app.gameParams;
    const c = p.clans;
    const { clan, g, c1, c2, s1, s2, a } = await demoClan();
    // C2 joined later: not enough tenure at the start of the election.
    const tick = c.election_candidate_min_tenure_ticks + 100;
    await startTick(app, 200);
    await app.prisma.clanMember.update({ where: { playerId: c2.playerId }, data: { joinedTick: 200 } });
    await startTick(app, tick);

    await deleteVia(g);

    const ballot = await openBallot(clan.id, 'ELECTION');
    expect(ballot).toMatchObject({
      trigger: 'GODFATHER_DELETED',
      opensTick: tick,
      closesTick: tick + c.election_duration_ticks,
      triggerDetail: { godfatherId: g.playerId },
    });
    expect(ballot!.candidates.map((x) => [x.playerId, x.tenureTicks])).toEqual([[c1.playerId, tick]]);
    expect(ballot!.voters.map((v) => v.playerId).sort()).toEqual(
      [c1, c2, s1, s2].map((u) => u.playerId).sort(),
    );
    const left = await app.prisma.clanMembershipEvent.findMany({ where: { clanId: clan.id } });
    expect(left).toMatchObject([{ playerId: g.playerId, change: 'LEFT', roleBefore: 'GODFATHER' }]);
    expect(await app.prisma.notification.count({ where: { type: 'CLAN_BALLOT' } })).toBe(5);

    // Details show the ballot, the overview shows that one runs.
    const view = (await api('GET', `/clans/${clan.id}/ballot`, s1.token)).json();
    expect(view.ballot).toMatchObject({ id: ballot!.id, kind: 'ELECTION', eligible: true, myVote: null });
    expect(view.ballot.candidates).toMatchObject([{ player: { id: c1.playerId }, rank: 'CAPO' }]);
    expect((await api('GET', `/clans/${clan.id}/ballot`, a.token)).json().ballot.eligible).toBe(false);
    const details = (await api('GET', `/clans/${clan.id}`, s1.token)).json();
    expect(details.clan.ballot).toMatchObject({ id: ballot!.id, kind: 'ELECTION' });

    // Votes: associates may not vote, only candidates can be chosen, the wrong ballot kind does not exist.
    expect(
      (await api('POST', `/clans/${clan.id}/ballot/vote`, a.token, { candidateId: c1.playerId })).statusCode,
    ).toBe(403);
    expect(
      (await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, { candidateId: c2.playerId })).json()
        .error.code,
    ).toBe('INVALID_CANDIDATE');
    expect((await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, { approve: true })).statusCode).toBe(
      404,
    );
    expect((await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, {})).statusCode).toBe(400);
    const ok = await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, { candidateId: c1.playerId });
    expect(ok.statusCode).toBe(200);
    expect((await api('GET', `/clans/${clan.id}/ballot`, s1.token)).json().ballot.myVote).toEqual({
      candidateId: c1.playerId,
    });
    // No outsiders.
    const outsider = await createUser(app);
    expect((await api('GET', `/clans/${clan.id}/ballot`, outsider.token)).statusCode).toBe(403);

    // During the election, payouts by players are blocked by the database (lock PAYOUT).
    await expect(
      inJournal(
        app,
        (tx) =>
          tx.clanTreasuryTransaction.create({
            data: {
              clanId: clan.id,
              playerId: c1.playerId,
              account: 'CASH',
              amount: -1n,
              balanceAfter: -1n,
              reason: 'PAYOUT',
            },
          }),
        { tick, actor: { type: 'PLAYER', playerId: c1.playerId } },
      ),
    ).rejects.toThrow(/CLAN_LOCKED_BY_ELECTION/);

    // Not yet due one tick before the end.
    expect(await processTick(app.prisma, p, app.world, ballot!.closesTick - 1)).toBe(true);
    expect(await openBallot(clan.id, 'ELECTION')).not.toBeNull();
    expect(await processTick(app.prisma, p, app.world, ballot!.closesTick)).toBe(true);

    const closed = await app.prisma.clanBallot.findUniqueOrThrow({
      where: { id: ballot!.id },
      include: { candidates: true },
    });
    expect(closed).toMatchObject({
      status: 'CLOSED',
      winnerId: c1.playerId,
      resolution: 'votes',
      closedTick: ballot!.closesTick,
    });
    expect(closed.candidates).toMatchObject([{ playerId: c1.playerId, votesCounted: 1, droppedOut: false }]);
    expect(await roleOf(c1.playerId)).toBe('GODFATHER');
    expect(
      await app.prisma.clanMembershipEvent.findFirst({
        where: { playerId: c1.playerId, change: 'ROLE_CHANGED' },
      }),
    ).toMatchObject({ roleBefore: 'CAPO', roleAfter: 'GODFATHER', ballotId: ballot!.id, reason: 'elected' });

    const after = (await api('GET', `/clans/${clan.id}/ballot`, s1.token)).json();
    expect(after.ballot).toBeNull();
    expect(after.last).toMatchObject({
      kind: 'ELECTION',
      winner: { id: c1.playerId },
      results: [{ votes: 1 }],
    });
    expect((await api('GET', `/clans/${clan.id}`, s1.token)).json().clan.ballot).toBeNull();
    expect(
      (await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, { candidateId: c1.playerId })).statusCode,
    ).toBe(404);

    // Export: own votes and membership history (formatVersion 8).
    const exp = (await api('GET', '/players/me/export', s1.token)).json();
    expect(exp.formatVersion).toBe(8);
    expect(exp.player.clanVotesCast).toMatchObject([{ ballotId: ballot!.id, candidateId: c1.playerId }]);
    expect(
      (await api('GET', '/players/me/export', c1.token)).json().player.clanMembershipEvents,
    ).toMatchObject([{ change: 'ROLE_CHANGED', roleAfter: 'GODFATHER' }]);
  });

  it('a tie between capos goes to the longer membership (resolution tiebreak)', async () => {
    const p = app.gameParams;
    const { clan, g, c1, c2, s1, s2 } = await demoClan();
    await startTick(app, 1);
    await app.prisma.clanMember.update({ where: { playerId: c1.playerId }, data: { joinedTick: 1 } });
    const tick = p.clans.election_candidate_min_tenure_ticks + 10;
    await startTick(app, tick);
    await deleteVia(g);
    // 1 : 1 between C1 (shorter) and C2 (longer membership).
    await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, { candidateId: c1.playerId });
    await api('POST', `/clans/${clan.id}/ballot/vote`, s2.token, { candidateId: c2.playerId });
    const ballot = await openBallot(clan.id, 'ELECTION');
    // The step needs its tick as WorldTick (FK of the journal rows).
    await startTick(app, ballot!.closesTick);
    await inJournal(app, (tx) => clanBallotStep(tx, p, ballot!.closesTick), { tick: ballot!.closesTick });
    expect(await app.prisma.clanBallot.findUniqueOrThrow({ where: { id: ballot!.id } })).toMatchObject({
      winnerId: c2.playerId,
      resolution: 'tiebreak',
    });
  });

  it('the last remaining member becomes godfather at once; the last one leaving dissolves the clan', async () => {
    const [g, s] = [await createUser(app), await createUser(app)];
    const clan = await createClan(app, 'DUO', [
      { playerId: g.playerId, role: 'GODFATHER' },
      { playerId: s.playerId, role: 'ASSOCIATE' },
    ]);
    await deleteVia(g);
    expect(await roleOf(s.playerId)).toBe('GODFATHER');
    expect(await app.prisma.clanBallot.count()).toBe(0);
    expect(await app.prisma.clanMembershipEvent.findFirst({ where: { playerId: s.playerId } })).toMatchObject(
      { change: 'ROLE_CHANGED', roleBefore: 'ASSOCIATE', roleAfter: 'GODFATHER', reason: 'single_member' },
    );
    await deleteVia(s);
    expect((await app.prisma.clan.findUniqueOrThrow({ where: { id: clan.id } })).dissolvedAt).not.toBeNull();
    expect(
      (
        await app.prisma.clanMembershipEvent.findMany({ where: { clanId: clan.id }, orderBy: { seq: 'asc' } })
      ).map((e) => e.change),
    ).toEqual(['LEFT', 'ROLE_CHANGED', 'LEFT', 'DISSOLVED']);
  });

  it('if every candidate leaves, the remaining members decide by rank, membership and id', async () => {
    const p = app.gameParams;
    const { clan, g, c1, c2, s1, s2, a } = await demoClan();
    const tick = p.clans.election_candidate_min_tenure_ticks + 1;
    await startTick(app, tick);
    await deleteVia(g);
    const ballot = await openBallot(clan.id, 'ELECTION');
    expect(ballot!.candidates.map((x) => x.playerId).sort()).toEqual([c1.playerId, c2.playerId].sort());
    // Both candidates go: C1 deletes the account, C2 leaves on its own (allowed during the election).
    await deleteVia(c1);
    await inJournal(app, (tx) => tx.clanMember.delete({ where: { playerId: c2.playerId } }), {
      tick,
      actor: { type: 'PLAYER', playerId: c2.playerId },
    });
    await startTick(app, ballot!.closesTick);
    await inJournal(app, (tx) => clanBallotStep(tx, p, ballot!.closesTick), { tick: ballot!.closesTick });
    const closed = await app.prisma.clanBallot.findUniqueOrThrow({ where: { id: ballot!.id } });
    // S1 and S2 are soldiers with the same tenure: the smaller id wins; the associate never.
    const expected = [s1.playerId, s2.playerId].sort()[0];
    expect(closed).toMatchObject({ status: 'CLOSED', winnerId: expected, resolution: 'fallback' });
    expect(await roleOf(expected!)).toBe('GODFATHER');
    expect(await roleOf(a.playerId)).toBe('ASSOCIATE');
  });
});

describe('no-confidence vote (F-CLN-09)', () => {
  it('needs a CAPO, has a cooldown and a quorum; passed → godfather demoted and not eligible', async () => {
    const p = app.gameParams;
    const c = p.clans;
    const { clan, g, c1, c2, s1, s2, a } = await demoClan();
    const tick = c.election_candidate_min_tenure_ticks + 5;
    await startTick(app, tick);

    expect((await api('POST', `/clans/${clan.id}/no-confidence`, s1.token)).statusCode).toBe(403);
    const opened = await api('POST', `/clans/${clan.id}/no-confidence`, c1.token);
    expect(opened.statusCode).toBe(200);
    expect(opened.json()).toMatchObject({ closesTick: tick + c.no_confidence_duration_ticks });
    expect((await api('POST', `/clans/${clan.id}/no-confidence`, c2.token)).json().error.code).toBe(
      'BALLOT_ALREADY_OPEN',
    );

    const ballot = await openBallot(clan.id, 'NO_CONFIDENCE');
    // Entitled: voters ≥ SOLDIER without the godfather.
    const entitled = [c1, c2, s1, s2];
    expect(ballot!.voters.map((v) => v.playerId).sort()).toEqual(entitled.map((u) => u.playerId).sort());
    const needed = noConfidenceNeeded(p, entitled.length);
    expect((await api('POST', `/clans/${clan.id}/ballot/vote`, g.token, { approve: false })).statusCode).toBe(
      403,
    );
    expect((await api('POST', `/clans/${clan.id}/ballot/vote`, a.token, { approve: true })).statusCode).toBe(
      403,
    );
    expect(
      (await api('POST', `/clans/${clan.id}/ballot/vote`, c1.token, { candidateId: c1.playerId })).statusCode,
    ).toBe(404);
    for (const u of entitled.slice(0, needed)) {
      expect(
        (await api('POST', `/clans/${clan.id}/ballot/vote`, u.token, { approve: true })).statusCode,
      ).toBe(200);
    }
    // A no-confidence vote alone locks nothing (only an election does).
    const view = (await api('GET', `/clans/${clan.id}/ballot`, c1.token)).json();
    expect(view.ballot).toMatchObject({ kind: 'NO_CONFIDENCE', myVote: { approve: true } });

    const end = ballot!.closesTick;
    await startTick(app, end);
    await inJournal(app, (tx) => clanBallotStep(tx, p, end), { tick: end });
    expect(await app.prisma.clanBallot.findUniqueOrThrow({ where: { id: ballot!.id } })).toMatchObject({
      status: 'CLOSED',
      eligibleAtEnd: entitled.length,
      yesVotes: needed,
      neededVotes: needed,
      passed: true,
    });
    expect(await roleOf(g.playerId)).toBe('CAPO');
    const election = await openBallot(clan.id, 'ELECTION');
    expect(election).toMatchObject({ trigger: 'NO_CONFIDENCE_PASSED', opensTick: end });
    expect(election!.candidates.map((x) => x.playerId)).not.toContain(g.playerId);
    expect(election!.candidates.map((x) => x.playerId).sort()).toEqual([c1.playerId, c2.playerId].sort());

    // Cooldown counts from the opening of the last no-confidence vote (after the election).
    const cooldownEnd = tick + c.no_confidence_cooldown_ticks;
    expect((await api('POST', `/clans/${clan.id}/no-confidence`, c1.token)).json().error.code).toBe(
      'CLAN_ELECTION_RUNNING',
    );
    await startTick(app, election!.closesTick);
    await inJournal(app, (tx) => clanBallotStep(tx, p, election!.closesTick), { tick: election!.closesTick });
    expect(await openBallot(clan.id, 'ELECTION')).toBeNull();
    // A capo who is not the new godfather (the godfather may not move it at all).
    const boss = await app.prisma.clanMember.findFirstOrThrow({
      where: { clanId: clan.id, role: 'GODFATHER' },
    });
    const mover = [c1, c2].find((u) => u.playerId !== boss.playerId)!;
    const cooled = await api('POST', `/clans/${clan.id}/no-confidence`, mover.token);
    expect(cooled.json().error).toMatchObject({
      code: 'NO_CONFIDENCE_COOLDOWN',
      details: { availableAtTick: cooldownEnd },
    });
  });

  it('fails below the quorum: nothing changes', async () => {
    const p = app.gameParams;
    const { clan, g, c1, c2, s1, s2 } = await demoClan();
    const tick = 10;
    await startTick(app, tick);
    await api('POST', `/clans/${clan.id}/no-confidence`, c1.token);
    const needed = noConfidenceNeeded(p, 4);
    const voters = [c1, c2, s1, s2];
    for (const u of voters.slice(0, needed - 1))
      await api('POST', `/clans/${clan.id}/ballot/vote`, u.token, { approve: true });
    for (const u of voters.slice(needed - 1))
      await api('POST', `/clans/${clan.id}/ballot/vote`, u.token, { approve: false });
    const ballot = await openBallot(clan.id, 'NO_CONFIDENCE');
    await startTick(app, ballot!.closesTick);
    await inJournal(app, (tx) => clanBallotStep(tx, p, ballot!.closesTick), { tick: ballot!.closesTick });
    expect(await app.prisma.clanBallot.findUniqueOrThrow({ where: { id: ballot!.id } })).toMatchObject({
      passed: false,
      yesVotes: needed - 1,
    });
    expect(await roleOf(g.playerId)).toBe('GODFATHER');
    expect(await openBallot(clan.id, 'ELECTION')).toBeNull();
  });
});

describe('resignation and inactivity (F-CLN-08)', () => {
  it('grace period: inactivity counts from max(last request, start of office)', async () => {
    const p = app.gameParams;
    const n = p.clans.inactive_pate_ticks;
    const { clan, g } = await demoClanTag('NEU');
    await startTick(app, 5);
    const thresholdStart = (await app.prisma.worldTick.findUniqueOrThrow({ where: { tick: 5 } })).startedAt;
    // Last seen long before tick 5, but became godfather (start of office) just after tick 5 started.
    await app.prisma.player.update({ where: { id: g.playerId }, data: { lastSeenAt: new Date(0) } });
    await inJournal(
      app,
      (tx) =>
        tx.clanMembershipEvent.create({
          data: {
            clanId: clan.id,
            playerId: g.playerId,
            change: 'ROLE_CHANGED',
            roleBefore: 'CAPO',
            roleAfter: 'GODFATHER',
            createdAt: new Date(thresholdStart.getTime() + 1),
          },
        }),
      { tick: 5 },
    );
    const step = async (tick: number) => {
      await startTick(app, tick);
      await inJournal(app, (tx) => clanBallotStep(tx, p, tick), { tick });
    };
    // Threshold tick 5: the start of office lies after its start → not inactive.
    await step(5 + n);
    expect(await app.prisma.clanBallot.count()).toBe(0);
    // Threshold tick 6 starts after the start of office → inactive.
    await app.prisma.worldTick.create({
      data: {
        tick: 6,
        parameterSetHash: app.world.parameterSetHash,
        startedAt: new Date(thresholdStart.getTime() + 2_000),
      },
    });
    await step(6 + n);
    expect(await openBallot(clan.id, 'ELECTION')).toMatchObject({ trigger: 'GODFATHER_INACTIVE' });
  });

  it('a no-confidence vote cancelled by an election does not start the cooldown', async () => {
    const p = app.gameParams;
    const { clan, g, c1, c2 } = await demoClan();
    await startTick(app, 8);
    expect((await api('POST', `/clans/${clan.id}/no-confidence`, c1.token)).statusCode).toBe(200);
    // The godfather resigns: the election replaces the open vote (CANCELLED).
    expect((await api('POST', `/clans/${clan.id}/resign`, g.token)).statusCode).toBe(200);
    expect(await app.prisma.clanBallot.findFirst({ where: { kind: 'NO_CONFIDENCE' } })).toMatchObject({
      status: 'CANCELLED',
    });
    const election = await openBallot(clan.id, 'ELECTION');
    await startTick(app, election!.closesTick);
    await inJournal(app, (tx) => clanBallotStep(tx, p, election!.closesTick), { tick: election!.closesTick });
    // Well within no_confidence_cooldown_ticks of the cancelled vote, a new one is possible. The new godfather
    // himself may not move it (403); any other capo may.
    expect(election!.closesTick - 8).toBeLessThan(p.clans.no_confidence_cooldown_ticks);
    const boss = await app.prisma.clanMember.findFirstOrThrow({
      where: { clanId: clan.id, role: 'GODFATHER' },
    });
    const byId = new Map([g, c1, c2].map((u) => [u.playerId, u]));
    expect(
      (await api('POST', `/clans/${clan.id}/no-confidence`, byId.get(boss.playerId)!.token)).statusCode,
    ).toBe(403);
    const mover = [c1, c2].find((u) => u.playerId !== boss.playerId)!;
    expect((await api('POST', `/clans/${clan.id}/no-confidence`, mover.token)).statusCode).toBe(200);
  });

  it('concurrent election starts in one clan are serialised (no 23505): the second sees the first', async () => {
    const p = app.gameParams;
    const { clan } = await demoClan();
    await startTick(app, 7);
    let opened!: () => void;
    let release!: () => void;
    const isOpen = new Promise<void>((r) => (opened = r));
    const released = new Promise<void>((r) => (release = r));
    // Transaction 1 opens the election and stays open until released.
    const first = inJournal(
      app,
      async (tx) => {
        const r = await startElection(tx, p, clan.id, 7, 'GODFATHER_RESIGNED');
        opened();
        await released;
        return r;
      },
      { tick: 7 },
    );
    await isOpen;
    // Transaction 2 starts while 1 is open; without the clan lock it would hit ClanBallot_one_open_per_kind.
    const second = inJournal(app, (tx) => startElection(tx, p, clan.id, 7, 'GODFATHER_DELETED'), { tick: 7 });
    await new Promise((r) => setTimeout(r, 200));
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe('opened');
    expect(b).toEqual({ status: 'running', ballotId: (a as { ballotId: string }).ballotId });
    expect(await app.prisma.clanBallot.count({ where: { clanId: clan.id } })).toBe(1);
  });

  it('the godfather resigns: becomes CAPO, the election starts; others and a lone godfather cannot', async () => {
    const { clan, g, c1 } = await demoClan();
    await startTick(app, 3);
    expect((await api('POST', `/clans/${clan.id}/resign`, c1.token)).statusCode).toBe(403);
    const res = await api('POST', `/clans/${clan.id}/resign`, g.token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'opened' });
    expect(await roleOf(g.playerId)).toBe('CAPO');
    expect(await openBallot(clan.id, 'ELECTION')).toMatchObject({ trigger: 'GODFATHER_RESIGNED' });

    const solo = await createUser(app);
    const own = await createClan(app, 'SOL', [{ playerId: solo.playerId, role: 'GODFATHER' }]);
    expect((await api('POST', `/clans/${own.id}/resign`, solo.token)).json().error.code).toBe('LAST_MEMBER');
  });

  it('an inactive godfather (before the start of tick t − inactive_pate_ticks) triggers one election per absence', async () => {
    const p = app.gameParams;
    const n = p.clans.inactive_pate_ticks;
    const { clan, g, c1, s1 } = await demoClan();
    const other = await demoClanTag('ZWO');
    await startTick(app, 5);
    const thresholdStart = (await app.prisma.worldTick.findUniqueOrThrow({ where: { tick: 5 } })).startedAt;
    // Last seen just before tick 5 started (but after tick 0, the world creation).
    const old = new Date(thresholdStart.getTime() - 1);
    await app.prisma.player.update({ where: { id: g.playerId }, data: { lastSeenAt: old } });
    // Seen after the threshold tick started: active.
    await app.prisma.player.update({
      where: { id: other.g.playerId },
      data: { lastSeenAt: new Date(thresholdStart.getTime() + 1_000) },
    });
    const step = async (tick: number) => {
      await startTick(app, tick);
      await inJournal(app, (tx) => clanBallotStep(tx, p, tick), { tick });
    };

    // One tick too early: the threshold tick lies before tick 5.
    await step(4 + n);
    expect(await app.prisma.clanBallot.count()).toBe(0);

    await step(5 + n);
    const ballot = await openBallot(clan.id, 'ELECTION');
    expect(ballot).toMatchObject({
      trigger: 'GODFATHER_INACTIVE',
      triggerDetail: { godfatherId: g.playerId, lastSeenAt: old.toISOString(), thresholdTick: 5 },
    });
    // He keeps the rank until the result and stands for election (clans.md, EX-CLN-08).
    expect(await roleOf(g.playerId)).toBe('GODFATHER');
    expect(ballot!.candidates.find((x) => x.playerId === g.playerId)).toMatchObject({
      rankAtOpen: 'GODFATHER',
    });
    expect(await openBallot(other.clan.id, 'ELECTION')).toBeNull();

    // No votes: the tie-break by rank keeps him; still absent, but no second election for this absence.
    await step(ballot!.closesTick);
    expect(await app.prisma.clanBallot.findUniqueOrThrow({ where: { id: ballot!.id } })).toMatchObject({
      winnerId: g.playerId,
      resolution: 'tiebreak',
    });
    expect(await roleOf(g.playerId)).toBe('GODFATHER');
    await step(ballot!.closesTick + 1);
    expect(await app.prisma.clanBallot.count()).toBe(1);

    // Seen again, then absent again: a new absence, a new election – this time he loses and becomes CAPO.
    const back = (await app.prisma.worldTick.findUniqueOrThrow({ where: { tick: ballot!.closesTick + 1 } }))
      .startedAt;
    await app.prisma.player.update({ where: { id: g.playerId }, data: { lastSeenAt: back } });
    const later = ballot!.closesTick + 2;
    await startTick(app, later);
    await step(later + n);
    const second = await openBallot(clan.id, 'ELECTION');
    expect(second).toMatchObject({ trigger: 'GODFATHER_INACTIVE' });
    await api('POST', `/clans/${clan.id}/ballot/vote`, s1.token, { candidateId: c1.playerId });
    await step(second!.closesTick);
    expect(await roleOf(c1.playerId)).toBe('GODFATHER');
    expect(await roleOf(g.playerId)).toBe('CAPO');
    expect(
      await app.prisma.clanMembershipEvent.findFirst({
        where: { playerId: g.playerId, change: 'ROLE_CHANGED' },
      }),
    ).toMatchObject({
      roleBefore: 'GODFATHER',
      roleAfter: 'CAPO',
      reason: 'lost_election',
      ballotId: second!.id,
    });
  });
});

async function demoClanTag(tag: string) {
  const [g, s] = [await createUser(app), await createUser(app)];
  const clan = await createClan(app, tag, [
    { playerId: g.playerId, role: 'GODFATHER' },
    { playerId: s.playerId, role: 'SOLDIER' },
  ]);
  return { clan, g, s };
}
