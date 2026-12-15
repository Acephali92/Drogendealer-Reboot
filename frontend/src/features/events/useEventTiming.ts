import { useTranslation } from 'react-i18next';
import type { CalendarEvent } from '@/api/types';
import { formatIsoDateShort } from '@/lib/time';

/** Wann läuft oder beginnt ein Event – kurz, für Karten und Listen. */
export function useEventTiming() {
  const { t } = useTranslation();
  return (e: CalendarEvent) =>
    e.active
      ? e.endsInDays === 0
        ? t('events.endsToday')
        : t('events.runsUntil', { date: formatIsoDateShort(e.to), count: e.endsInDays })
      : e.startsInDays === 1
        ? t('events.startsTomorrow')
        : t('events.startsIn', { date: formatIsoDateShort(e.from), count: e.startsInDays });
}
