import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DebtTrapHint } from './DebtTrapHint';

const state = {
  inTrap: true,
};
vi.mock('@/api/queries', () => ({
  useMe: () => ({ data: { id: 'p1' } }),
  useLoanShark: () => ({
    data: {
      name: 'Kredithai Kalle',
      openLoan: state.inTrap ? { outstanding: '1' } : null,
      conditions: { assets: { ok: true }, inCity: { ok: true } },
    },
  }),
  useInventory: () => ({ data: { items: [] } }),
}));

const view = () =>
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <DebtTrapHint />
    </MemoryRouter>,
  );

describe('DebtTrapHint', () => {
  beforeEach(() => {
    localStorage.clear();
    state.inTrap = true;
  });

  afterEach(() => vi.restoreAllMocks());

  it('zeigt Variante A mit Namen des Kredithais, Link zum Konto und lässt sich schließen', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
    view();
    const note = screen.getByRole('complementary', { name: 'Hinweis' });
    expect(note).toHaveTextContent('Kredithai Kalle schaut schon etwas schief');
    expect(screen.getByRole('link', { name: 'Zum Konto' })).toHaveAttribute('href', '/konto#konto-loeschen');
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(localStorage.getItem('dd-debt-hint:p1')).not.toBeNull();
  });

  it('zeigt Variante B', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    view();
    expect(screen.getByRole('complementary', { name: 'Hinweis' })).toHaveTextContent(
      'Kein Geld, keine Ware, aber Schulden',
    );
  });

  it('zeigt ihn innerhalb von 7 Tagen nicht erneut', () => {
    localStorage.setItem('dd-debt-hint:p1', String(Date.now() - 60_000));
    view();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('erscheint beim Übergang in die Schuldenfalle während des Spiels (F-ML-11)', () => {
    state.inTrap = false;
    const { rerender } = view();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    state.inTrap = true;
    rerender(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <DebtTrapHint />
      </MemoryRouter>,
    );
    expect(screen.getByRole('complementary', { name: 'Hinweis' })).toBeInTheDocument();
  });

  it('zeigt nichts ohne Schuldenfalle', () => {
    state.inTrap = false;
    view();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(localStorage.getItem('dd-debt-hint:p1')).toBeNull();
  });
});
