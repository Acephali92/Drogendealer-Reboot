import { render, screen } from '@testing-library/react';
import type { CityFacts as Facts, FactSource } from '@/api/types';
import { CityFacts } from './CityFacts';

let facts: Facts | null = null;
vi.mock('@/api/queries', () => ({ useCityFacts: () => ({ data: facts }) }));

const ATTR_MAC = 'Quelle: The Economist, Big-Mac-Index (CC BY 4.0), Auszug und Rundung durch das Projekt';
const ATTR_POP = 'Quelle: Eurostat (urb_cpop1), Auszug durch das Projekt';
const src = (attribution: string, licenseName: string | null): FactSource => ({
  attribution,
  license: 'ausführlicher Lizenztext',
  licenseName,
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  url: 'https://github.com/TheEconomist/big-mac-data',
  retrieved: '2026-12-11',
});
const bigMac = (licenseName: string | null): NonNullable<Facts['bigMac']> => ({
  dollarPrice: 5.43,
  eurValuation: -0.2324,
  euroArea: false,
  indexEntity: 'Czech Republic',
  date: '2026-07-01',
  source: src(ATTR_MAC, licenseName),
});

describe('CityFacts (T-128, ADR-025 Punkt 7)', () => {
  it('zeigt Hinweis, ungekürzte Quelle und Lizenzlink mit Kurznamen; null-Blöcke fehlen', () => {
    facts = { population: null, bigMac: bigMac('CC BY 4.0') };
    render(<CityFacts slug="prag" cityName="Prag" />);
    expect(screen.getByText('Reale Daten, kein Einfluss aufs Spiel')).toBeVisible();
    expect(screen.getByText(ATTR_MAC, { exact: false })).toBeVisible();
    const lic = screen.getByRole('link', { name: 'CC BY 4.0' });
    expect(lic).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
    expect(lic).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Gegenüber dem Euro 23 % unterbewertet')).toBeInTheDocument();
    expect(screen.queryByText(/Einwohner \(/)).not.toBeInTheDocument();
  });

  it('nimmt „Lizenz“ als Linktext, wenn licenseName fehlt, und blendet einen fehlenden Big-Mac-Wert aus', () => {
    facts = {
      population: { value: 1_301_432, year: 2025, label: 'Praha', source: src(ATTR_POP, null) },
      bigMac: null,
    };
    render(<CityFacts slug="prag" cityName="Prag" />);
    expect(screen.getByRole('link', { name: 'Lizenz' })).toBeInTheDocument();
    expect(screen.getByText(ATTR_POP, { exact: false })).toBeVisible();
    expect(screen.getByText('Gebiet laut Statistik: Praha')).toBeInTheDocument();
    expect(screen.queryByText(/Big-Mac/)).not.toBeInTheDocument();
  });

  it('zeigt nichts ohne Daten (404 oder beide Fakten null)', () => {
    facts = null;
    const { container, rerender } = render(<CityFacts slug="x" cityName="X" />);
    expect(container).toBeEmptyDOMElement();
    facts = { population: null, bigMac: null };
    rerender(<CityFacts slug="x" cityName="X" />);
    expect(container).toBeEmptyDOMElement();
  });
});
