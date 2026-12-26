import * as E from './engine';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const H = 3_600_000;

function setup() {
  const s = E.createState(NOW, 9);
  const reg = (n: string) =>
    E.playerForToken(
      s,
      E.register(s, { email: `${n}@b.de`, username: n, password: 'geheim123', ageConfirmed: true }, NOW)
        .accessToken,
    );
  const boss = reg('Boss');
  const capo = reg('Capo');
  const soldat = reg('Soldat');
  boss.bank = 100_000_000;
  const { clan } = E.clanCreate(s, boss, { name: 'Testfamilie', tag: 'TF' }, NOW);
  const row = s.clans.find((c) => c.id === clan.id)!;
  row.members.push({ playerId: capo.id, role: 'CAPO', joinedAt: NOW - 30 * 24 * H });
  row.members.push({ playerId: soldat.id, role: 'SOLDIER', joinedAt: NOW - 2 * H });
  return { s, boss, capo, soldat, id: clan.id };
}

const code = (fn: () => unknown) => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return `${(e as E.MockApiError).status} ${(e as E.MockApiError).code}`;
  }
};

describe('Mock: Clan-Wahl (T-309)', () => {
  it('Rücktritt startet eine Wahl; geheime Stimmen, änderbar; Ergebnis erst nach dem Ende', () => {
    const { s, boss, capo, soldat, id } = setup();
    expect(code(() => E.resignGodfather(s, capo, id, NOW))).toBe('403 FORBIDDEN');
    E.resignGodfather(s, boss, id, NOW);
    expect(E.clanGet(s, boss, id, NOW).clan.ballot?.kind).toBe('ELECTION');
    const open = E.ballotGet(s, soldat, id, NOW).ballot!;
    expect(open.trigger).toBe('GODFATHER_RESIGNED');
    expect(open.candidates.map((c) => c.player.name)).toEqual(['Capo']); // nur Capo hat genug Zugehörigkeit
    expect(open.eligible).toBe(true);
    E.ballotVote(s, soldat, id, { candidateId: capo.id }, NOW + 1);
    expect(E.ballotGet(s, soldat, id, NOW + 2).ballot!.myVote).toEqual({ candidateId: capo.id });
    expect(E.ballotGet(s, boss, id, NOW + 2).ballot!.myVote).toBeNull(); // fremde Stimme bleibt geheim
    expect(code(() => E.ballotVote(s, soldat, id, { candidateId: 'x' }, NOW + 3))).toBe(
      '400 INVALID_CANDIDATE',
    );
    const later = NOW + 13 * H;
    const res = E.ballotGet(s, soldat, id, later);
    expect(res.ballot).toBeNull();
    expect(res.last).toMatchObject({ kind: 'ELECTION', winner: { name: 'Capo' } });
    expect(E.clanGet(s, soldat, id, later).clan.members.find((m) => m.playerId === capo.id)?.role).toBe(
      'GODFATHER',
    );
  });

  it('Misstrauensvotum: ab Capo, Sperrfrist, angenommen → Pate wird Capo und Neuwahl ohne ihn', () => {
    const { s, boss, capo, soldat, id } = setup();
    expect(code(() => E.noConfidence(s, soldat, id, NOW))).toBe('403 FORBIDDEN');
    expect(code(() => E.noConfidence(s, boss, id, NOW))).toBe('403 FORBIDDEN'); // Pate selbst (#169)
    E.noConfidence(s, capo, id, NOW);
    expect(code(() => E.noConfidence(s, capo, id, NOW + 1))).toBe('409 BALLOT_ALREADY_OPEN');
    E.ballotVote(s, capo, id, { approve: true }, NOW + 1);
    E.ballotVote(s, soldat, id, { approve: true }, NOW + 1);
    expect(code(() => E.ballotVote(s, boss, id, { approve: false }, NOW + 1))).toBe('403 NOT_ELIGIBLE');
    const after = NOW + 40 * 60_000; // Mock rafft die Zeit: 72 Ticks à 30 s = 36 min
    const res = E.ballotGet(s, soldat, id, after);
    expect(res.last).toMatchObject({ kind: 'NO_CONFIDENCE', passed: true, yes: 2, needed: 2 });
    expect(res.ballot?.trigger).toBe('NO_CONFIDENCE_PASSED');
    expect(res.ballot?.candidates.some((c) => c.player.id === boss.id)).toBe(false);
    expect(code(() => E.noConfidence(s, capo, id, after + 1))).toBe('409 CLAN_ELECTION_RUNNING');
  });

  it('einziges Mitglied kann nicht zurücktreten', () => {
    const s = E.createState(NOW, 3);
    const p = E.playerForToken(
      s,
      E.register(s, { email: 'a@b.de', username: 'Allein', password: 'geheim123', ageConfirmed: true }, NOW)
        .accessToken,
    );
    p.bank = 100_000_000;
    const { clan } = E.clanCreate(s, p, { name: 'Einsam', tag: 'EIN' }, NOW);
    expect(code(() => E.resignGodfather(s, p, clan.id, NOW))).toBe('409 LAST_MEMBER');
  });
});
