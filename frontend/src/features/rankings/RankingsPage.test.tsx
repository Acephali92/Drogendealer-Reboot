import { fireEvent, render, screen } from '@testing-library/react';
import type { Ranking, RankingType } from '@/api/types';
import { RankingsPage } from './RankingsPage';

let ranking: (t: RankingType) => Ranking;
let clanId: string | null = null;
vi.mock('@/api/queries', () => ({
  useRanking: (t: RankingType) => ({ data: ranking(t), isPending: false, isError: false }),
  useMe: () => ({ data: { id: 'p-me', clanId } }),
}));

const row = (rank: number, value: string, isMe = false) => ({
  rank,
  id: `p${rank}`,
  name: `Spieler ${rank}`,
  tag: null,
  level: 3,
  value,
  isMe,
});
const list = (t: RankingType, extra: Partial<Ranking> = {}): Ranking => ({
  type: t,
  total: 120,
  limit: 50,
  offset: 0,
  rows: [row(1, '900000'), row(2, '-13500')],
  me: null,
  updatedAt: null,
  ...extra,
});

describe('RankingsPage (T-304, T-804)', () => {
  it('zeigt den eigenen Platz außerhalb der Seite und negative Werte rot mit Minus', () => {
    ranking = (t) => list(t, { me: { rank: 87, value: '-13500' } });
    render(<RankingsPage />);
    expect(screen.getByRole('tab', { name: 'Nettovermögen' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Dein Platz: 87 von 120/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Zu meinem Platz' })).toBeVisible();
    const negative = screen.getAllByText(/^−135\s€$/);
    expect(negative.length).toBeGreaterThan(0);
    for (const el of negative) expect(el).toHaveClass('text-danger');
  });

  it('erklärt bei zwischengespeicherter Liste, dass Neue erst ab dem nächsten Takt erscheinen', () => {
    ranking = (t) => list(t, { updatedAt: new Date().toISOString() });
    render(<RankingsPage />);
    expect(screen.getByText('Du erscheinst ab dem nächsten Takt in der Rangliste.')).toBeVisible();
    expect(screen.getByText(/^Stand:/)).toBeVisible();
  });

  it('sagt in der Clan-Rangliste ohne Clan, warum es keinen Platz gibt', () => {
    clanId = null;
    ranking = (t) => list(t, { updatedAt: new Date().toISOString() });
    render(<RankingsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Clans' }));
    expect(screen.getByText('Ohne Clan kein Platz in der Clan-Rangliste.')).toBeVisible();
  });
});
