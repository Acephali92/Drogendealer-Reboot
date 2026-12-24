import { api, ApiError, retryAfterSeconds } from './client';
import { useAuth } from '@/stores/auth';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('api client', () => {
  beforeEach(() => {
    useAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it('sendet Bearer-Token und parst JSON', async () => {
    useAuth.getState().setSession({ accessToken: 'A1', refreshToken: 'R1' });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { ok: 1 }));
    await expect(api('GET', '/x')).resolves.toEqual({ ok: 1 });
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer A1');
  });

  it('erneuert bei 401 den Token (Rotation) und wiederholt die Anfrage', async () => {
    useAuth.getState().setSession({ accessToken: 'ALT', refreshToken: 'R1' });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHORIZED', message: 'abgelaufen' } }))
      .mockResolvedValueOnce(json(200, { accessToken: 'NEU', refreshToken: 'R2' }))
      .mockResolvedValueOnce(json(200, { ok: 2 }));
    await expect(api('GET', '/x')).resolves.toEqual({ ok: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useAuth.getState().refreshToken).toBe('R2');
    expect(useAuth.getState().accessToken).toBe('NEU');
  });

  it('meldet ab, wenn der Refresh scheitert', async () => {
    useAuth.getState().setSession({ accessToken: 'ALT', refreshToken: 'R1' });
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHORIZED', message: 'x' } }))
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHORIZED', message: 'x' } }));
    await expect(api('GET', '/x')).rejects.toBeInstanceOf(ApiError);
    expect(useAuth.getState().refreshToken).toBeNull();
  });

  it('sendet bei Spielzügen einen Idempotency-Key und nutzt ihn bei der Wiederholung erneut', async () => {
    useAuth.getState().setSession({ accessToken: 'ALT', refreshToken: 'R1' });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { error: { code: 'INVALID_ACCESS_TOKEN', message: 'x' } }))
      .mockResolvedValueOnce(json(200, { accessToken: 'NEU', refreshToken: 'R2' }))
      .mockResolvedValueOnce(json(200, { ok: 1 }));
    await api('POST', '/laundering', { body: { tier: 'gambling', amount: '100' } });
    const key = (c: number) =>
      (fetchMock.mock.calls[c]![1]!.headers as Record<string, string>)['Idempotency-Key'];
    expect(key(0)).toMatch(/.{8,}/);
    expect(key(2)).toBe(key(0));
    expect(key(1)).toBeUndefined(); // Refresh ist anonym, ohne Schlüssel
  });

  it('nutzt für jede neue Aktion einen neuen Schlüssel, für GET keinen', async () => {
    useAuth.getState().setSession({ accessToken: 'A1', refreshToken: 'R1' });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(200, {}));
    await api('POST', '/loan-shark');
    await api('POST', '/loan-shark');
    await api('GET', '/laundering');
    const keys = fetchMock.mock.calls.map(
      (c) => (c[1]!.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[2]).toBeUndefined();
  });

  it('übersetzt das Fehlerformat {error:{code,message}}', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json(409, { error: { code: 'INSUFFICIENT_FUNDS', message: 'zu arm' } }),
    );
    await expect(api('POST', '/trade', { anonymous: true })).rejects.toMatchObject({
      status: 409,
      code: 'INSUFFICIENT_FUNDS',
    });
  });

  it('übernimmt fachliche details (z. B. PRICE_CHANGED)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json(409, { error: { code: 'PRICE_CHANGED', message: 'x', details: { total: '12345' } } }),
    );
    await expect(api('POST', '/trade', { anonymous: true })).rejects.toMatchObject({
      code: 'PRICE_CHANGED',
      details: { total: '12345' },
    });
  });

  it('liest bei 429 die Wartezeit aus details, sonst aus Retry-After (T-804)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            message: 'x',
            details: { action: 'trade', scope: 'account', retryAfterSeconds: 7 },
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' } },
      ),
    );
    await expect(api('GET', '/x', { anonymous: true })).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 7,
    });
  });

  it('rechnet Retry-After in ganze Sekunden um und begrenzt unsinnige Werte', () => {
    const now = Date.parse('2026-12-24T12:00:00Z');
    expect(retryAfterSeconds(undefined, '12')).toBe(12);
    expect(retryAfterSeconds(undefined, 'Thu, 24 Dec 2026 12:00:30 GMT', now)).toBe(30);
    expect(retryAfterSeconds({ retryAfterSeconds: 0.2 }, null)).toBe(1);
    expect(retryAfterSeconds(undefined, '999999')).toBe(3600);
    expect(retryAfterSeconds(undefined, 'bald')).toBeUndefined();
    expect(retryAfterSeconds(undefined, null)).toBeUndefined();
  });
});
