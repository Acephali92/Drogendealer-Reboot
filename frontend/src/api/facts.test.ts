import { safeHttpsUrl, toCityFacts } from './adapters';
import type { CityFactsDto, FactSourceDto } from './contract';
import { formatIsoDate } from '@/lib/time';

const source: FactSourceDto = {
  attribution: 'Quelle: Test',
  license: 'CC BY 4.0 (Daten von The Economist); Software MIT',
  licenseName: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  url: 'https://example.org/daten',
  retrieved: '2026-12-11',
};

const dto = (facts: Partial<CityFactsDto['facts']>): CityFactsDto => ({
  city: 'prag',
  notice: 'Reale Daten, kein Einfluss aufs Spiel',
  facts: { population: null, bigMac: null, ...facts },
});

describe('Reale Daten (T-128)', () => {
  it('lässt nur https-Links durch', () => {
    expect(safeHttpsUrl('https://ec.europa.eu/x')).toBe('https://ec.europa.eu/x');
    expect(safeHttpsUrl('http://ec.europa.eu/x')).toBeNull();
    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpsUrl('kein link')).toBeNull();
    expect(safeHttpsUrl(undefined)).toBeNull();
  });

  it('wandelt Big-Mac-Strings in Zahlen und erkennt den Euroraum', () => {
    const mac = { dollarPrice: '5.43', eurRawValuation: '-0.2324', date: '2026-07-01', source };
    const cz = toCityFacts(dto({ bigMac: { ...mac, indexEntity: 'Czech Republic' } })).bigMac!;
    expect(cz).toMatchObject({ dollarPrice: 5.43, eurValuation: -0.2324, euroArea: false });
    const de = toCityFacts(
      dto({ bigMac: { ...mac, indexEntity: 'Euro area', eurRawValuation: '0' } }),
    ).bigMac!;
    expect(de.euroArea).toBe(true);
    expect(de.eurValuation).toBe(0);
  });

  it('verwirft unlesbare Preise und unsichere Quellen-Links', () => {
    const bad = toCityFacts(
      dto({
        bigMac: { dollarPrice: 'n/a', eurRawValuation: '', date: '2026-07-01', indexEntity: 'X', source },
        population: { value: 1, year: 2025, label: 'X', source: { ...source, url: 'javascript:void 0' } },
      }),
    );
    expect(bad.bigMac).toBeNull();
    expect(bad.population!.source.url).toBeNull();
    expect(bad.population!.source.licenseUrl).toBe(source.licenseUrl);
    expect(bad.population!.source.licenseName).toBe('CC BY 4.0');
    const noName = toCityFacts(
      dto({ population: { value: 1, year: 2025, label: 'X', source: { ...source, licenseName: null } } }),
    );
    expect(noName.population!.source.licenseName).toBeNull();
  });

  it('formatiert ISO-Daten deutsch', () => {
    expect(formatIsoDate('2026-07-01')).toBe('1. Juli 2026');
    expect(formatIsoDate('kaputt')).toBe('kaputt');
  });
});
