import { ExternalLink, Globe2, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { useCityFacts } from '@/api/queries';
import type { FactSource } from '@/api/types';
import { Panel } from '@/components/ui/Panel';
import { Badge } from '@/components/ui/Badge';
import { formatNumber } from '@/lib/money';
import { formatIsoDate } from '@/lib/time';

const usdFmt = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' });

function ExtLink({ href, title, children }: { href: string; title?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      className="whitespace-nowrap text-brass underline-offset-2 hover:underline"
    >
      {children}
      <ExternalLink className="ml-0.5 inline h-3 w-3 align-[-1px]" aria-hidden />
    </a>
  );
}

/** Quellenangabe nach data/real-world/README.md: attribution ungekürzt, Lizenz verlinkt. */
function Source({ source }: { source: FactSource }) {
  const { t } = useTranslation();
  return (
    <p className="mt-1 text-xs leading-relaxed text-ink-faint">
      {source.attribution}
      {source.url && (
        <>
          {' · '}
          <ExtLink href={source.url}>{t('facts.data')}</ExtLink>
        </>
      )}
      {source.licenseUrl && (
        <>
          {' · '}
          <ExtLink href={source.licenseUrl} title={source.license}>
            {source.licenseName ?? t('facts.license')}
          </ExtLink>
        </>
      )}
      {' · '}
      {t('facts.retrieved', { date: formatIsoDate(source.retrieved) })}
    </p>
  );
}

function Fact({
  label,
  value,
  hint,
  source,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  source: FactSource;
}) {
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-sm text-ink-muted">{label}</dt>
        <dd className="num text-right text-sm font-medium text-ink">{value}</dd>
      </div>
      {hint && <p className="mt-0.5 text-xs text-ink-muted">{hint}</p>}
      <Source source={source} />
    </div>
  );
}

/** Reale Zahlen zur Stadt (ADR-025, T-128). Reine Info: fehlt der Endpunkt oder gibt es keine Daten, bleibt das Feld weg. */
export function CityFacts({ slug, cityName }: { slug: string; cityName: string }) {
  const { t } = useTranslation();
  const { data } = useCityFacts(slug);
  if (!data || (!data.population && !data.bigMac)) return null;
  const { population: pop, bigMac: mac } = data;

  let valuation: string | null = null;
  if (mac && !mac.euroArea && mac.eurValuation !== null) {
    const pct = Math.round(Math.abs(mac.eurValuation) * 100);
    valuation =
      pct === 0
        ? t('facts.bigMacEven')
        : t(mac.eurValuation < 0 ? 'facts.bigMacUnder' : 'facts.bigMacOver', { pct });
  }

  return (
    <Panel title={t('facts.title')} icon={<Globe2 className="h-4 w-4" />}>
      <Badge tone="info" className="max-w-full whitespace-normal">
        <Info className="h-3 w-3 shrink-0" aria-hidden /> {t('facts.notice')}
      </Badge>
      <dl className="mt-1 divide-y divide-line/5">
        {pop && (
          <Fact
            label={t('facts.population', { year: pop.year })}
            value={formatNumber(pop.value)}
            hint={
              pop.label && pop.label !== cityName ? t('facts.populationArea', { area: pop.label }) : undefined
            }
            source={pop.source}
          />
        )}
        {mac && (
          <Fact
            label={t('facts.bigMac', { date: formatIsoDate(mac.date) })}
            value={usdFmt.format(mac.dollarPrice)}
            hint={mac.euroArea ? t('facts.bigMacEuroArea') : valuation}
            source={mac.source}
          />
        )}
      </dl>
      <p className="mt-2 text-xs text-ink-muted">{t('facts.footnote')}</p>
    </Panel>
  );
}
