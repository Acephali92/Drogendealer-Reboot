import * as E from './engine';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const FALLBACKS = {
  goods: 'goods/_fallback.svg',
  vehicles: 'vehicles/_fallback.svg',
  weapons: 'weapons/_fallback.svg',
};

function setup() {
  const s = E.createState(NOW, 7);
  const auth = E.register(
    s,
    { email: 't@b.de', username: 'Tuersteher', password: 'geheim123', ageConfirmed: true },
    NOW,
  );
  return { s, p: E.playerForToken(s, auth.accessToken) };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as E.MockApiError).status + ' ' + (e as E.MockApiError).code;
  }
  return 'ok';
};

describe('Mock: Türsteher-Kontrolle (T-806, Vertrag aus #149)', () => {
  afterEach(() => localStorage.removeItem('dd-mock-checkpoint'));

  it('blockiert Spielzüge erst, wenn der Schalter gesetzt ist, und meldet 428 mit checkpointId', () => {
    const { s, p } = setup();
    expect(code(() => E.checkpointGate(s, p, FALLBACKS, NOW))).toBe('ok');
    localStorage.setItem('dd-mock-checkpoint', '1');
    expect(code(() => E.checkpointGate(s, p, FALLBACKS, NOW))).toBe('428 CHECKPOINT_REQUIRED');
    expect(E.playerDto(s, p).checkpoint?.id).toBe(p.checkpoint!.id);
    const task = E.checkpointDto(p, NOW);
    expect(task.cards).toHaveLength(6);
    expect(task.textOptions).toHaveLength(6);
    expect(task.prompt).toMatch(/^Zeig mir alle /);
  });

  it('falsche Antwort: neue Aufgabe, 409 bis zum Ablauf der Minute; richtige Antwort gibt frei', () => {
    const { s, p } = setup();
    localStorage.setItem('dd-mock-checkpoint', '1');
    code(() => E.checkpointGate(s, p, FALLBACKS, NOW));
    const id = p.checkpoint!.id;
    const wrong = E.answerCheckpoint(p, id, { optionIds: [] }, FALLBACKS, NOW);
    expect(wrong).toEqual({ ok: false, retryAt: new Date(NOW + 60_000).toISOString() });
    expect(code(() => E.answerCheckpoint(p, id, { optionIds: [] }, FALLBACKS, NOW + 1_000))).toBe(
      '409 CHECKPOINT_RETRY_LATER',
    );
    const right = E.answerCheckpoint(p, id, { cardIds: p.checkpoint!.rightCards }, FALLBACKS, NOW + 61_000);
    expect(right).toEqual({ ok: true });
    expect(p.checkpoint).toBeNull();
    expect(localStorage.getItem('dd-mock-checkpoint')).toBeNull();
    expect(code(() => E.checkpointGate(s, p, FALLBACKS, NOW + 62_000))).toBe('ok');
  });

  it('abgelaufene Kontrolle: 410', () => {
    const { s, p } = setup();
    localStorage.setItem('dd-mock-checkpoint', '1');
    code(() => E.checkpointGate(s, p, FALLBACKS, NOW));
    const id = p.checkpoint!.id;
    expect(code(() => E.answerCheckpoint(p, id, { optionIds: [] }, FALLBACKS, NOW + 11 * 60_000))).toBe(
      '410 CHECKPOINT_EXPIRED',
    );
  });
});
