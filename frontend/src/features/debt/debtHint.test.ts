import type { Inventory, LoanShark } from '@/api/types';
import {
  DEBT_HINT_INTERVAL_MS,
  isDue,
  isInDebtTrap,
  pickVariant,
  readLastShown,
  writeLastShown,
} from './debtHint';

const loanShark = (
  over: Partial<LoanShark> = {},
  cond: Partial<LoanShark['conditions']> = {},
): LoanShark => ({
  name: 'Kredithai',
  amount: '100000',
  repayTotal: '100000',
  repaymentRate: 0.5,
  eligible: false,
  conditions: {
    vehicles: { current: 0, max: 0, ok: true },
    weapons: { current: 0, max: 0, ok: true },
    assets: { current: '1200', maxExclusive: '20000', ok: true },
    noOpenLoan: { ok: false },
    inCity: { ok: true },
    ...cond,
  },
  openLoan: { principal: '100000', repayTotal: '100000', outstanding: '80000', openedTick: 1 },
  ...over,
});
const inv = (quantities: number[]): Inventory => ({
  capacity: 60,
  used: 0,
  items: quantities.map((quantity, i) => ({
    commodity: { id: `c${i}` } as Inventory['items'][number]['commodity'],
    quantity,
    avgBuyPrice: '100',
  })),
});

describe('Schuldenfalle-Hinweis (T-130)', () => {
  it('erkennt die Schuldenfalle nur, wenn alle Bedingungen gelten', () => {
    expect(isInDebtTrap(loanShark(), inv([]))).toBe(true);
    expect(isInDebtTrap(loanShark(), inv([0, 0]))).toBe(true);
    expect(isInDebtTrap(loanShark({ openLoan: null }), inv([]))).toBe(false);
    expect(
      isInDebtTrap(
        loanShark({}, { assets: { current: '50000', maxExclusive: '20000', ok: false } }),
        inv([]),
      ),
    ).toBe(false);
    expect(isInDebtTrap(loanShark({}, { inCity: { ok: false } }), inv([]))).toBe(false);
    expect(isInDebtTrap(loanShark({}, { inCity: undefined }), inv([]))).toBe(false);
    expect(isInDebtTrap(loanShark(), inv([3]))).toBe(false);
  });

  it('zeigt höchstens alle 7 Tage', () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    expect(isDue(null, now)).toBe(true);
    expect(isDue(now - DEBT_HINT_INTERVAL_MS + 1, now)).toBe(false);
    expect(isDue(now - DEBT_HINT_INTERVAL_MS, now)).toBe(true);
    expect(isDue(now + 60_000, now)).toBe(true); // Uhr zurückgestellt: nicht für immer sperren
  });

  it('merkt sich den Zeitpunkt je Spieler und übersteht einen gesperrten Speicher', () => {
    localStorage.clear();
    expect(readLastShown('p1')).toBeNull();
    writeLastShown('p1', 1234);
    expect(readLastShown('p1')).toBe(1234);
    expect(readLastShown('p2')).toBeNull();
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readLastShown('p1')).toBeNull();
    expect(() => writeLastShown('p1', 1)).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });

  it('wählt beide Textvarianten', () => {
    expect(pickVariant(() => 0.1)).toBe('A');
    expect(pickVariant(() => 0.9)).toBe('B');
  });
});
