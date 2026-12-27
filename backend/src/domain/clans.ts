/**
 * Election of a new godfather and no-confidence vote (F-CLN-08/09, ADR-018, T-309). 1:1 from verify.py
 * `election_candidates`, `election_result`, `no_confidence`. The database counts the same way
 * (`clan_election_standing`, `clan_no_confidence_result`); these functions select candidates and voters
 * when a ballot opens and serve as the reference in tests.
 */
import type { ClanRank, GameParameters } from './parameters/schema.js';

export interface ClanMemberInfo {
  readonly id: string;
  readonly rank: ClanRank;
  /** Membership in ticks. */
  readonly tenure: number;
  /** Deposed by a no-confidence vote: not eligible in this election unless nobody else is left. */
  readonly excluded?: boolean;
}

/** Rank index: 0 = GODFATHER … 4 = ASSOCIATE (order of clans.ranks). */
export function rankIndex(p: GameParameters, rank: ClanRank): number {
  const i = p.clans.ranks.indexOf(rank);
  if (i < 0) throw new RangeError(`unknown clan rank ${rank}`);
  return i;
}

/** True if `rank` is at least `min` (a lower index is a higher rank). */
export function rankAtLeast(p: GameParameters, rank: ClanRank, min: ClanRank): boolean {
  return rankIndex(p, rank) <= rankIndex(p, min);
}

/**
 * F-CLN-08: the godfather is inactive if max(last authenticated request, start of office) lay before the start
 * of tick (tick − inactive_pate_ticks); the start of office is a grace period for a freshly elected godfather.
 * Ticks are those that were running then. The tick job checks the same condition via WorldTick.startedAt
 * (election.service).
 */
export function pateInactive(
  p: GameParameters,
  lastSeenTick: number,
  tick: number,
  officeStartTick = 0,
): boolean {
  return Math.max(lastSeenTick, officeStartTick) < tick - p.clans.inactive_pate_ticks;
}

/**
 * F-CLN-08: eligible are members with rank ≥ election_candidate_min_rank and membership ≥
 * election_candidate_min_tenure_ticks; if nobody qualifies, everyone from election_voter_min_rank; else all.
 */
export function electionCandidates(p: GameParameters, members: readonly ClanMemberInfo[]): ClanMemberInfo[] {
  const c = p.clans;
  const pool =
    members.filter((m) => !m.excluded).length > 0 ? members.filter((m) => !m.excluded) : [...members];
  const stages: ((m: ClanMemberInfo) => boolean)[] = [
    (m) =>
      rankAtLeast(p, m.rank, c.election_candidate_min_rank) &&
      m.tenure >= c.election_candidate_min_tenure_ticks,
    (m) => rankAtLeast(p, m.rank, c.election_voter_min_rank),
    () => true,
  ];
  for (const stage of stages) {
    const candidates = pool.filter(stage);
    if (candidates.length > 0) return candidates;
  }
  return pool;
}

/** F-CLN-08: members entitled to vote (rank ≥ election_voter_min_rank). */
export function electionVoters(p: GameParameters, members: readonly ClanMemberInfo[]): ClanMemberInfo[] {
  return members.filter((m) => rankAtLeast(p, m.rank, p.clans.election_voter_min_rank));
}

/** Order of the standing: more votes, higher rank, longer membership, smaller id. */
export function compareCandidates(
  p: GameParameters,
  a: ClanMemberInfo,
  votesA: number,
  b: ClanMemberInfo,
  votesB: number,
): number {
  if (votesA !== votesB) return votesB - votesA;
  const r = rankIndex(p, a.rank) - rankIndex(p, b.rank);
  if (r !== 0) return r;
  if (a.tenure !== b.tenure) return b.tenure - a.tenure;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * F-CLN-08: a single member becomes godfather at once; otherwise the simple majority of valid votes (votes of
 * entitled voters for candidates), ties and no votes by rank, membership and id. `votes`: voter → candidate.
 */
export function electionResult(
  p: GameParameters,
  members: readonly ClanMemberInfo[],
  votes: Readonly<Record<string, string>>,
): string {
  if (members.length === 0) throw new RangeError('election without members');
  if (members.length === 1) return members[0]!.id;
  const candidates = electionCandidates(p, members);
  const ids = new Set(candidates.map((m) => m.id));
  const voters = new Set(electionVoters(p, members).map((m) => m.id));
  const tally = new Map(candidates.map((m) => [m.id, 0]));
  for (const [voter, candidate] of Object.entries(votes)) {
    if (voters.has(voter) && ids.has(candidate)) tally.set(candidate, tally.get(candidate)! + 1);
  }
  return [...candidates].sort((a, b) => compareCandidates(p, a, tally.get(a.id)!, b, tally.get(b.id)!))[0]!
    .id;
}

/** F-CLN-09: Ja ≥ ⌈num · n / den⌉ with n = entitled voters without the godfather; never passed without voters. */
export function noConfidenceNeeded(p: GameParameters, eligible: number): number {
  const { no_confidence_quorum_num: num, no_confidence_quorum_den: den } = p.clans;
  return Math.floor((num * eligible + den - 1) / den);
}

export function noConfidence(
  p: GameParameters,
  members: readonly ClanMemberInfo[],
  godfatherId: string,
  yes: ReadonlySet<string>,
): { eligible: number; needed: number; yes: number; passed: boolean } {
  const eligible = electionVoters(p, members).filter((m) => m.id !== godfatherId);
  const needed = noConfidenceNeeded(p, eligible.length);
  const got = eligible.filter((m) => yes.has(m.id)).length;
  return { eligible: eligible.length, needed, yes: got, passed: eligible.length > 0 && got >= needed };
}
