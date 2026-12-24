import { act, fireEvent, render, screen } from '@testing-library/react';
import { ApiError } from '@/api/client';
import { errorMessage } from '@/lib/errors';
import { ErrorState } from './Feedback';

const limited = (seconds?: number) =>
  new ApiError(429, 'RATE_LIMITED', 'Too many requests', { action: 'lists', scope: 'account' }, seconds);

describe('Fehleranzeige bei 429 (T-804)', () => {
  afterEach(() => vi.useRealTimers());

  it('nennt die Wartezeit in der Meldung', () => {
    expect(errorMessage(limited(12))).toBe('Zu viele Anfragen. Kurz durchatmen, in 12 s geht es weiter.');
    expect(errorMessage(limited())).toBe('Zu viele Versuche. Kurz durchatmen.');
  });

  it('gibt „Nochmal versuchen“ erst nach der Wartezeit frei', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<ErrorState error={limited(3)} onRetry={onRetry} />);
    const btn = screen.getByRole('button', { name: 'Nochmal versuchen (3 s)' });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onRetry).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(3_100));
    const ready = screen.getByRole('button', { name: 'Nochmal versuchen' });
    expect(ready).toBeEnabled();
    fireEvent.click(ready);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('lässt andere Fehler unverändert', () => {
    render(<ErrorState error={new ApiError(0, 'NETWORK_ERROR', 'x')} onRetry={() => {}} />);
    expect(screen.getByText('Server nicht erreichbar.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Nochmal versuchen' })).toBeEnabled();
  });
});
