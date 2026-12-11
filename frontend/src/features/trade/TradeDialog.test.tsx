import { act, fireEvent, render, screen } from '@testing-library/react';
import type { MarketEntry } from '@/api/types';
import { ApiError } from '@/api/client';
import { TradeDialog } from './TradeDialog';

const mutate = vi.fn();
const quoteData = (quantity: number | null) => ({
  side: 'BUY',
  quantity,
  total: quantity ? '10000' : null,
  payment: quantity ? { cash: '4000', bank: '6000' } : null,
  loanRepayment: null,
  unitPrice: quantity ? '1000' : null,
  maxQuantity: 30,
  limitedBy: 'CAPACITY',
  spread: 0.1,
  stock: 5000,
});

vi.mock('@/api/queries', () => ({
  useTrade: () => ({ mutate, isPending: false }),
  useQuote: ({ quantity }: { quantity: number }) => ({
    data: quoteData(quantity || null),
    isFetching: false,
    isPending: false,
    isError: false,
  }),
}));
vi.mock('virtual:game-images', () => ({
  imageFallbacks: { goods: null, vehicles: null, weapons: null, armor: null, crew: null, ships: null },
}));

const entry: MarketEntry = {
  commodity: {
    id: 'c1',
    slug: 'gras',
    name: 'Grünzeug',
    realm: 'earth',
    basePrice: '1000',
    unitVolume: 2,
    image: null,
  },
  stock: 5000,
  referencePrice: '1000',
  activeEvent: null,
  eventTicksLeft: null,
  trend: 'FLAT',
  updatedAt: '',
};

function setup() {
  vi.useFakeTimers();
  render(
    <TradeDialog
      entry={entry}
      initialSide="BUY"
      owned={undefined}
      citySlug="berlin"
      cityId="city_berlin"
      cargo={{ used: 0, capacity: 60, free: 60 }}
      onClose={() => undefined}
    />,
  );
  fireEvent.change(screen.getByLabelText('Menge'), { target: { value: '10' } });
  act(() => void vi.advanceTimersByTime(400));
}

describe('TradeDialog', () => {
  afterEach(() => {
    vi.useRealTimers();
    mutate.mockReset();
  });

  it('zeigt Maximum, Begrenzung und die Aufteilung Bargeld/Bank aus der Vorschau', () => {
    setup();
    expect(screen.getByText(/Begrenzt durch: Laderaum/)).toBeInTheDocument();
    expect(screen.getByText(/40\s€ Bargeld und 60\s€ vom Bankkonto/)).toBeInTheDocument();
  });

  it('sendet expectedTotal und bietet bei PRICE_CHANGED den neuen Preis an', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: /10 kaufen/ }));
    expect(mutate.mock.calls[0]![0]).toMatchObject({ quantity: 10, expectedTotal: '10000' });
    const { onError } = mutate.mock.calls[0]![1];
    act(() => onError(new ApiError(409, 'PRICE_CHANGED', 'x', { total: '10500' })));
    expect(screen.getByRole('alert')).toHaveTextContent('105');
    fireEvent.click(screen.getByRole('button', { name: 'Zum neuen Preis' }));
    expect(mutate.mock.calls[1]![0]).toMatchObject({ expectedTotal: '10500' });
  });
});
