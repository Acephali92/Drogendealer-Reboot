import {
  affordable,
  formatMoney,
  formatPercent,
  formatVolume,
  formatWeight,
  multiplyMoney,
  percentDelta,
  toCents,
} from './money';

describe('money', () => {
  it('parst Cent-Strings als BigInt', () => {
    expect(toCents('3000000')).toBe(3000000n);
    expect(toCents('9007199254740993123')).toBe(9007199254740993123n);
    expect(toCents('kaputt')).toBe(0n);
  });

  it('formatiert deutsch mit Euro', () => {
    expect(formatMoney('3000000')).toBe('30.000\u00a0€');
    expect(formatMoney('12345')).toBe('123,45\u00a0€');
    expect(formatMoney('-500', { cents: true })).toBe('−5,00\u00a0€');
    expect(formatMoney('500', { signed: true })).toBe('+5\u00a0€');
  });

  it('rechnet Mengen und Budget ohne Fließkomma', () => {
    expect(multiplyMoney('3500', 3)).toBe(10500n);
    expect(affordable('3000000', '3500')).toBe(857);
    expect(affordable('100', '0')).toBe(0);
  });

  it('berechnet prozentuale Abweichung', () => {
    expect(percentDelta('150', '100')).toBe(50);
    expect(percentDelta('90', '100')).toBe(-10);
    expect(percentDelta('90', '0')).toBeNull();
  });

  it('formatiert Volumen und Prozent', () => {
    expect(formatVolume(60)).toBe('60\u00a0VE');
    expect(formatVolume(12.5)).toBe('12,5\u00a0VE');
    expect(formatPercent(0.55)).toBe('55\u00a0%');
  });

  it('formatiert Gewicht', () => {
    expect(formatWeight(750)).toBe('750\u00a0g');
    expect(formatWeight(242_500)).toBe('242,5\u00a0kg');
  });
});
