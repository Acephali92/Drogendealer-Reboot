import { estimateCredit, eurosToCents, maxLaunderEuros, pct } from './amount';

describe('Geldwäsche-Beträge', () => {
  it('begrenzt auf Bargeld und Tagesrest', () => {
    expect(maxLaunderEuros('250000', '100000')).toBe(1000);
    expect(maxLaunderEuros('5050', '100000')).toBe(50);
    expect(maxLaunderEuros('0', '100000')).toBe(0);
  });
  it('rechnet Euro in Cent und schätzt die Gutschrift', () => {
    expect(eurosToCents(1500)).toBe('150000');
    expect(eurosToCents(-3)).toBe('0');
    expect(estimateCredit('100000', 0.88)).toBe(88000n);
    expect(pct(0.925)).toBe('93\u00a0%');
  });
});
