import { fireEvent, render, screen } from '@testing-library/react';
import type { ClanBallot, OpenBallot } from '@/api/types';
import { BallotPanel } from './BallotPanel';

let state: ClanBallot;
const calls: unknown[] = [];
vi.mock('@/api/queries', () => ({
  useClanBallot: () => ({ data: state, isPending: false, isError: false }),
  useWorldClock: () => ({ data: { tickMs: 600_000 } }),
  useBallotAction: (_id: string, fn: (v: unknown) => unknown) => ({
    isPending: false,
    mutate: (v: unknown) => {
      calls.push(v);
      fn(v);
    },
  }),
}));
vi.mock('@/api/endpoints', () => ({
  clanApi: {
    vote: (_id: string, body: unknown) => calls.push(['vote', body]),
    noConfidence: () => calls.push(['noConfidence']),
    resign: () => calls.push(['resign']),
  },
}));

const closesAt = new Date(Date.now() + 5 * 3_600_000).toISOString();
const election = (eligible: boolean, myVote: OpenBallot['myVote'] = null) =>
  ({
    ballot: {
      id: 'b1',
      kind: 'ELECTION',
      trigger: 'GODFATHER_RESIGNED',
      opensTick: 1,
      closesTick: 73,
      closesAt,
      candidates: [
        { player: { id: 'p1', name: 'Don_Paolo' }, rank: 'CAPO', tenureTicks: 1_440 },
        { player: { id: 'p2', name: 'KalteHand' }, rank: 'SOLDIER', tenureTicks: 30 },
      ],
      eligible,
      myVote,
    },
    last: null,
  }) as ClanBallot;

describe('Clan-Wahl (T-309)', () => {
  beforeEach(() => (calls.length = 0));

  it('zeigt Anlass, Kandidaten mit Rang und Zugehörigkeit und schickt die gewählte Stimme', () => {
    state = election(true);
    render(<BallotPanel clanId="c1" myRole="SOLDIER" />);
    expect(screen.getByText('Wahl des Paten')).toBeVisible();
    expect(screen.getByText(/Der Pate ist zurückgetreten\./)).toBeVisible();
    expect(screen.getByText('seit 10 Tagen im Clan')).toBeVisible();
    expect(screen.getByText('seit 5 Std. im Clan')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Stimme abgeben' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /Don_Paolo/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Stimme abgeben' }));
    expect(calls).toContainEqual(['vote', { candidateId: 'p1' }]);
    expect(screen.getByText(/Zwischenstände gibt es nicht/)).toBeVisible();
  });

  it('nicht stimmberechtigt: Hinweis, keine Auswahl', () => {
    state = election(false);
    render(<BallotPanel clanId="c1" myRole="ASSOCIATE" />);
    expect(screen.getByText(/darfst du nicht mitstimmen/)).toBeVisible();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('Misstrauensvotum: Ja/Nein mit gedrückter eigener Stimme', () => {
    state = {
      ballot: {
        ...election(true).ballot!,
        kind: 'NO_CONFIDENCE',
        trigger: 'MOTION',
        candidates: [],
        myVote: { approve: false },
      },
      last: null,
    };
    render(<BallotPanel clanId="c1" myRole="CAPO" />);
    expect(screen.getByRole('button', { name: 'Nein, der Pate bleibt' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ja, der Pate soll gehen' }));
    expect(calls).toContainEqual(['vote', { approve: true }]);
  });

  it('ohne laufende Abstimmung: Capo darf beantragen, Pate zurücktreten; Ergebnis der letzten Wahl', () => {
    state = {
      ballot: null,
      last: {
        id: 'b0',
        kind: 'ELECTION',
        closedTick: 70,
        resolution: 'tiebreak',
        winner: { id: 'p1', name: 'Don_Paolo' },
        results: [
          { player: { id: 'p1', name: 'Don_Paolo' }, votes: 1, droppedOut: false },
          { player: { id: 'p2', name: 'KalteHand' }, votes: 1, droppedOut: true },
        ],
      },
    };
    const { unmount } = render(<BallotPanel clanId="c1" myRole="CAPO" />);
    expect(screen.getByText('Don_Paolo ist Pate geworden.')).toBeVisible();
    expect(screen.getByText(/Gleichstand oder keine Stimmen/)).toBeVisible();
    expect(screen.getAllByText('1 Stimme')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Als Pate zurücktreten' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Misstrauensvotum beantragen' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Misstrauensvotum beantragen' }).at(-1)!);
    expect(calls).toContainEqual(['noConfidence']);
    unmount();
    render(<BallotPanel clanId="c1" myRole="GODFATHER" />);
    expect(screen.queryByRole('button', { name: 'Misstrauensvotum beantragen' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Als Pate zurücktreten' })).toBeVisible();
  });
});
