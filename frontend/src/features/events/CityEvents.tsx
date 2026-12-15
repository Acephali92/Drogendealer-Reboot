import { PartyPopper, Siren } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCalendarEvents, useCommodityNames } from '@/api/queries';
import type { CalendarEvent } from '@/api/types';
import { Panel } from '@/components/ui/Panel';
import { Badge } from '@/components/ui/Badge';
import { useEventTiming } from './useEventTiming';

function EventRow({ e }: { e: CalendarEvent }) {
  const { t } = useTranslation();
  const name = useCommodityNames();
  const timing = useEventTiming();
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-ink">{e.name}</span>
        {e.active && <Badge tone="neon">{t('events.active')}</Badge>}
        {e.morePolice && (
          <Badge tone="warn">
            <Siren className="h-3 w-3" aria-hidden /> {t('events.morePolice')}
          </Badge>
        )}
      </div>
      <p className="mt-0.5 text-xs text-ink-muted">{timing(e)}</p>
      {e.demandGoods.length > 0 && (
        <p className="mt-1 text-sm text-ink-muted">
          {t('events.demand', { goods: e.demandGoods.map(name).join(', ') })}
        </p>
      )}
    </li>
  );
}

/** Großevents der Stadt (T-132): laufende zuerst, dann die nächsten 30 Tage. Ohne Events bleibt das Feld weg. */
export function CityEvents({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const { data } = useCalendarEvents();
  const events = data?.events.filter((e) => e.city.slug === slug) ?? [];
  if (events.length === 0) return null;
  return (
    <Panel title={t('events.title')} icon={<PartyPopper className="h-4 w-4" />}>
      <ul className="divide-y divide-line/5">
        {events.map((e) => (
          <EventRow key={e.id} e={e} />
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-faint">{t('events.footnote')}</p>
    </Panel>
  );
}

/** Kurzer Hinweis auf der Reisekarte: laufendes oder nächstes Event der Zielstadt. */
export function TravelEventHint({ events }: { events: CalendarEvent[] }) {
  const { t } = useTranslation();
  const timing = useEventTiming();
  const e = events[0];
  if (!e) return null;
  return (
    <div className="flex items-start gap-1.5 border-t border-line/5 px-4 py-2 text-xs">
      <PartyPopper className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass" aria-hidden />
      <span className="min-w-0">
        <span className="font-medium text-ink">{e.name}</span>
        <span className="text-ink-muted"> · {timing(e)}</span>
        {e.morePolice && (
          <span className="ml-1 inline-flex items-center gap-0.5 whitespace-nowrap text-warn">
            <Siren className="h-3 w-3" aria-hidden /> {t('events.morePolice')}
          </span>
        )}
      </span>
    </div>
  );
}
