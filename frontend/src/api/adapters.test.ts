import {
  DEFAULT_TICK_MS,
  toCheckpoint,
  toNotification,
  toPlayer,
  toRanking,
  toWorldClock,
  withTrend,
} from './adapters';
import type { PlayerDto } from './contract';

describe('adapters', () => {
  it('leitet currentCityId aus currentCity ab', () => {
    const dto = { currentCity: { id: 'c1', slug: 'berlin', name: 'Pleitenberg' } } as PlayerDto;
    expect(toPlayer(dto).currentCityId).toBe('c1');
    expect(toPlayer({ ...dto, currentCity: null }).currentCityId).toBeNull();
  });

  it('markiert den eigenen Ranglisten-Eintrag', () => {
    const r = toRanking(
      {
        type: 'wealth',
        total: 2,
        limit: 50,
        offset: 0,
        entries: [
          { rank: 1, player: { id: 'a', name: 'A', level: 3, clanTag: 'BVF' }, value: '100' },
          { rank: 2, player: { id: 'me', name: 'Ich', level: 1, clanTag: null }, value: '50' },
        ],
      },
      { playerId: 'me' },
    );
    expect(r.rows.map((x) => x.isMe)).toEqual([false, true]);
    expect(r.rows[0]!.tag).toBe('BVF');
  });

  it('übernimmt eigenen Platz und Seite, falls geliefert (T-304)', () => {
    const base = { type: 'wealth' as const, total: 120, limit: 50, offset: 50, entries: [] };
    const withMe = toRanking(
      { ...base, me: { rank: 117, value: '-13500' }, updatedAt: '2026-12-15T10:00:00Z' },
      {},
    );
    expect(withMe).toMatchObject({ offset: 50, limit: 50, me: { rank: 117, value: '-13500' } });
    expect(withMe.updatedAt).toBe('2026-12-15T10:00:00Z');
    const without = toRanking(base, {});
    expect(without.me).toBeNull();
    expect(without.updatedAt).toBeNull();
  });

  it('ordnet Meldungstypen und Links zu', () => {
    const base = { id: '1', title: 't', body: null, readAt: null, createdAt: '' };
    expect(toNotification({ ...base, type: 'CLAN_INVITE', data: null })).toMatchObject({
      kind: 'CLAN_INVITE',
      link: '/clans',
    });
    expect(toNotification({ ...base, type: 'X', data: { link: '/konto' } })).toMatchObject({
      kind: 'SYSTEM',
      link: '/konto',
    });
    expect(toNotification({ ...base, type: 'X', data: { link: 'https://evil.example' } }).link).toBeNull();
  });

  it('leitet Preistrends aus Folgeabrufen ab', () => {
    expect(withTrend('c', 'w', '100')).toBe('FLAT');
    expect(withTrend('c', 'w', '120')).toBe('UP');
    expect(withTrend('c', 'w', '120')).toBe('UP');
    expect(withTrend('c', 'w', '90')).toBe('DOWN');
  });

  it('liest die Weltuhr und fällt bei Lücken auf sichere Werte zurück (T-807a)', () => {
    expect(
      toWorldClock({
        tick: 42,
        lastProcessedTick: 41,
        tickStartedAt: '2026-12-15T12:00:00.000Z',
        nextTickAt: '2026-12-15T12:10:00.000Z',
        tickMinutes: 10,
      }),
    ).toEqual({ tick: 42, nextTickAtMs: Date.parse('2026-12-15T12:10:00.000Z'), tickMs: 600_000 });
    expect(
      toWorldClock({
        tick: null,
        lastProcessedTick: null,
        tickStartedAt: null,
        nextTickAt: 'x',
        tickMinutes: 0,
      }),
    ).toEqual({ tick: null, nextTickAtMs: null, tickMs: DEFAULT_TICK_MS });
  });

  it('lässt beim Türsteher nur eigene oder https-Bildpfade zu (T-806)', () => {
    const c = toCheckpoint({
      id: 'cp',
      prompt: 'Zeig mir alle Waffen',
      cards: [
        { id: 'a', imageUrl: '/checkpoint/cp/cards/x' },
        { id: 'b', imageUrl: '//fremd.example/x.png' },
        { id: 'c', imageUrl: 'javascript:alert(1)' },
        { id: 'd', imageUrl: 'https://cdn.example/x.webp' },
      ],
      textOptions: [{ id: 'o', label: 'Messer' }],
      expiresAt: '2026-12-24T12:10:00.000Z',
    });
    expect(c.cards.map((x) => x.id)).toEqual(['a', 'd']);
  });
});
