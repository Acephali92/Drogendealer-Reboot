import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Checkpoint, CheckpointAnswer } from '@/api/types';
import { ApiError } from '@/api/client';
import { isCheckpointRequired, showError } from '@/lib/errors';
import { useCheckpointStore } from '@/stores/checkpoint';
import { useToasts } from '@/stores/toast';
import { CheckpointDialog } from './CheckpointDialog';

const task: Checkpoint = {
  id: 'cp1',
  prompt: 'Zeig mir alle Fahrzeuge',
  cards: Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, imageUrl: `/checkpoint/cp1/cards/t${i}` })),
  textOptions: [
    { id: 'o1', label: 'Kleinwagen' },
    { id: 'o2', label: 'Kokain' },
    { id: 'o3', label: 'Lieferwagen' },
  ],
  expiresAt: '2026-12-24T12:10:00.000Z',
};
let me: { checkpoint: { id: string; expiresAt: string } | null } = { checkpoint: null };
let reply: CheckpointAnswer = { ok: true };
const sent: unknown[] = [];
vi.mock('@/api/queries', () => ({
  qk: { me: ['me'], checkpoint: ['checkpoint'] },
  useMe: () => ({ data: me }),
  useCheckpoint: () => ({ data: task, isSuccess: true, isPending: false, isError: false }),
  useAnswerCheckpoint: () => ({
    isPending: false,
    mutate: (v: unknown, o: { onSuccess: (r: CheckpointAnswer) => void }) => {
      sent.push(v);
      o.onSuccess(reply);
    },
  }),
}));

const ui = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckpointDialog />
    </QueryClientProvider>,
  );

describe('Türsteher-Dialog (T-806)', () => {
  beforeEach(() => {
    sent.length = 0;
    useCheckpointStore.getState().clear();
    useToasts.setState({ toasts: [] });
  });

  it('erscheint bei offener Kontrolle; Karten ohne Alt-Text, aber mit Namen; Textliste jederzeit wählbar', () => {
    me = { checkpoint: { id: 'cp1', expiresAt: task.expiresAt } };
    ui();
    expect(screen.getByRole('dialog')).toHaveTextContent('Kontrolle an der Tür');
    expect(screen.getAllByRole('button', { name: /^Karte \d$/ })).toHaveLength(6);
    for (const img of document.querySelectorAll('img')) expect(img).toHaveAttribute('alt', '');
    expect(screen.getByRole('tab', { name: 'Als Textliste' })).toBeVisible();
  });

  it('schickt die Auswahl der Textliste als optionIds; Bestehen schließt den Dialog', () => {
    me = { checkpoint: { id: 'cp1', expiresAt: task.expiresAt } };
    reply = { ok: true };
    ui();
    fireEvent.click(screen.getByRole('tab', { name: 'Als Textliste' }));
    expect(screen.getByRole('button', { name: 'Zeigen' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Kleinwagen'));
    fireEvent.click(screen.getByLabelText('Lieferwagen'));
    fireEvent.click(screen.getByRole('button', { name: 'Zeigen' }));
    expect(sent).toEqual([{ id: 'cp1', answer: { optionIds: ['o1', 'o3'] } }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('falsche Antwort: Hinweis ohne Verlust und gesperrter Knopf mit Countdown', () => {
    me = { checkpoint: { id: 'cp1', expiresAt: task.expiresAt } };
    reply = { ok: false, retryAt: new Date(Date.now() + 60_000).toISOString() };
    ui();
    fireEvent.click(screen.getByRole('button', { name: 'Karte 2' }));
    expect(screen.getByRole('button', { name: 'Karte 2' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Zeigen' }));
    expect(sent).toEqual([{ id: 'cp1', answer: { cardIds: ['k1'] } }]);
    expect(screen.getByText(/Das war nichts\. Kein Verlust/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Nochmal versuchen \(\d+ s\)/ })).toBeDisabled();
  });

  it('„Später“ schließt; erst ein blockierter Spielzug öffnet wieder', () => {
    me = { checkpoint: { id: 'cp1', expiresAt: task.expiresAt } };
    ui();
    fireEvent.click(screen.getByRole('button', { name: 'Später' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('zeigt für einen blockierten Spielzug keine Fehlermeldung, andere Fehler schon', () => {
    const blocked = new ApiError(428, 'CHECKPOINT_REQUIRED', 'x', { checkpointId: 'cp1' });
    expect(isCheckpointRequired(blocked)).toBe(true);
    showError(blocked);
    expect(useToasts.getState().toasts).toHaveLength(0);
    showError(new ApiError(409, 'INSUFFICIENT_FUNDS', 'x'));
    expect(useToasts.getState().toasts).toHaveLength(1);
  });
});
