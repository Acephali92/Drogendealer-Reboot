import { render, screen } from '@testing-library/react';
import { toCalendarEvents } from '@/api/adapters';
import type { CalendarEventsDto } from '@/api/contract';
import { CityEvents, TravelEventHint } from './CityEvents';

const dto: CalendarEventsDto = {
  today: '2026-12-31',
  events: [
    {
      key: 'silvester_berlin',
      name: 'Silvester am Brandenburger Tor',
      city: { id: 'c1', slug: 'berlin', name: 'Berlin' },
      from: '2026-12-30',
      to: '2027-01-01',
      active: true,
      demandGoods: ['kokain', 'ecstasy'],
      morePolice: true,
    },
    {
      key: 'stadtfest_leipzig',
      name: 'Stadtfest',
      city: { id: 'c2', slug: 'leipzig', name: 'Leipzig' },
      from: '2027-01-05',
      to: '2027-01-07',
      active: false,
      demandGoods: [],
      morePolice: false,
    },
  ],
};
const data = toCalendarEvents(dto);

vi.mock('@/api/queries', () => ({
  useCalendarEvents: () => ({ data }),
  useCommodityNames: () => (slug: string) => ({ kokain: 'Kokain', ecstasy: 'Ecstasy' })[slug] ?? slug,
}));

describe('Großevents (T-132)', () => {
  it('rechnet Tage relativ zum Spieltag', () => {
    expect(data.events[0]).toMatchObject({
      startsInDays: 0,
      endsInDays: 1,
      id: 'silvester_berlin:2026-12-30',
    });
    expect(data.events[1]).toMatchObject({ startsInDays: 5 });
  });

  it('zeigt das laufende Event der Stadt qualitativ, ohne Zahlenfaktoren', () => {
    render(<CityEvents slug="berlin" />);
    expect(screen.getByText('Silvester am Brandenburger Tor')).toBeInTheDocument();
    expect(screen.getByText('läuft')).toBeInTheDocument();
    expect(screen.getByText(/mehr Polizei/)).toBeInTheDocument();
    expect(screen.getByText('Gefragt: Kokain, Ecstasy')).toBeInTheDocument();
    expect(screen.getByText('läuft bis 1. Jan. (noch 1 Tag)')).toBeInTheDocument();
    expect(screen.queryByText('Stadtfest')).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('blendet das Feld ohne Events der Stadt aus', () => {
    const { container } = render(<CityEvents slug="hamburg" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('zeigt auf der Reisekarte den Beginn kommender Events', () => {
    render(<TravelEventHint events={[data.events[1]!]} />);
    expect(screen.getByText('Stadtfest')).toBeInTheDocument();
    expect(screen.getByText(/ab 5\. Jan\. · in 5 Tagen/)).toBeInTheDocument();
    expect(screen.queryByText(/mehr Polizei/)).not.toBeInTheDocument();
  });
});
