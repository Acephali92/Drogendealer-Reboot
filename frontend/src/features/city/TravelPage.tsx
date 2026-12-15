import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpDown, Car, Package, Search, Shield, ShieldAlert, TrainFront } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CalendarEvent, CityConnection, TravelQuoteOption } from '@/api/types';
import { useCalendarEvents, useCity, useStartTravel, useTravelQuote } from '@/api/queries';
import { useGame } from '@/features/game/useGame';
import { PageHeader } from '@/components/layout/PageHeader';
import { CityArt } from '@/components/ui/CityArt';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { ErrorState, Skeleton } from '@/components/ui/Feedback';
import { formatMoney, formatNumber, formatPercent, formatVolume } from '@/lib/money';
import { formatDuration } from '@/lib/time';
import { errorMessage } from '@/lib/errors';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';
import { TravelProgress } from './TravelProgress';
import { TravelEventHint } from '@/features/events/CityEvents';

/** Kontrollrisiko als Ampel (F-TRV-04). */
const riskTone = (p: number) => (p >= 0.3 ? 'text-danger' : p >= 0.1 ? 'text-warn' : 'text-neon');

function OptionButton({ o, disabled, onGo }: { o: TravelQuoteOption; disabled: boolean; onGo: () => void }) {
  const { t } = useTranslation();
  const blocked = !o.affordable || !o.fits;
  return (
    <button
      disabled={blocked || disabled}
      onClick={onGo}
      className="flex w-full items-start gap-3 rounded-xl bg-surface-2 p-3 text-left ring-1 ring-line/10 transition hover:ring-brass/50 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brass/10 text-brass">
        {o.mode === 'TRAIN' ? <TrainFront className="h-5 w-5" /> : <Car className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block font-semibold text-ink">
          {o.mode === 'TRAIN'
            ? t('travel.modeTrain')
            : (o.vehicle?.vehicleType.name ?? t('travel.modeVehicle'))}
        </span>
        <span className="block text-xs text-ink-muted">
          {formatDuration(o.durationSeconds)} · {formatMoney(o.cost)}
        </span>
        <span className="flex flex-wrap gap-x-3 text-xs">
          <span className={cn('inline-flex items-center gap-1', o.fits ? 'text-ink-faint' : 'text-danger')}>
            <Package className="h-3 w-3" aria-hidden />
            {formatVolume(o.used)} / {formatVolume(o.capacity)}
          </span>
          <span className={cn('inline-flex items-center gap-1', riskTone(o.control.trip))}>
            <ShieldAlert className="h-3 w-3" aria-hidden />
            {t('travel.controlRisk', { pct: formatPercent(o.control.trip) })}
          </span>
        </span>
        {!o.fits && <span className="block text-xs text-danger">{t('travel.cargoTooLarge')}</span>}
        {o.fits && !o.affordable && (
          <span className="block text-xs text-danger">{t('travel.noFuelMoney')}</span>
        )}
      </span>
    </button>
  );
}

function TravelDialog({ target, onClose }: { target: CityConnection | null; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const quote = useTravelQuote(target?.toCity.slug);
  const start = useStartTravel();
  const go = (o: TravelQuoteOption) =>
    target &&
    start.mutate(
      { toCitySlug: target.toCity.slug, mode: o.mode },
      {
        onSuccess: () => {
          toast.info(t('travel.started', { city: target.toCity.name }));
          onClose();
          navigate('/');
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={t('travel.confirmTitle', { city: target?.toCity.name ?? '' })}
      size="sm"
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t('app.cancel')}
        </Button>
      }
    >
      {target && (
        <div className="space-y-3">
          <p className="text-sm text-ink-muted">
            {t('travel.chooseMode')}{' '}
            <span className="text-ink-faint">({formatNumber(target.distanceKm)} km)</span>
          </p>
          {quote.isPending && <Skeleton className="h-20" />}
          {quote.isError && <ErrorState error={quote.error} onRetry={() => quote.refetch()} />}
          {quote.data?.options.map((o) => (
            <OptionButton key={o.mode} o={o} disabled={start.isPending} onGo={() => go(o)} />
          ))}
          {quote.data && quote.data.options.some((o) => o.control.trip > 0) && (
            <p className="text-xs text-ink-faint">{t('travel.controlHint')}</p>
          )}
        </div>
      )}
    </Modal>
  );
}

export function TravelPage() {
  const { t } = useTranslation();
  const { player, city, traveling, travel, destination, cityById } = useGame();
  const detail = useCity(city?.slug);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'distance' | 'name'>('distance');
  const [target, setTarget] = useState<CityConnection | null>(null);
  const calendar = useCalendarEvents();
  /** Laufende Events und solche, die in den nächsten 14 Tagen beginnen, je Zielstadt (T-132) */
  const eventsByCity = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of calendar.data?.events ?? []) {
      if (!e.active && e.startsInDays > 14) continue;
      m.set(e.city.slug, [...(m.get(e.city.slug) ?? []), e]);
    }
    return m;
  }, [calendar.data]);

  const list = useMemo(() => {
    const rows = (detail.data?.connections ?? [])
      .map((c) => ({ c, city: cityById(c.toCityId) }))
      .filter((x) => x.city && x.city.name.toLowerCase().includes(q.trim().toLowerCase()));
    return sort === 'name' ? rows.sort((a, b) => a.city!.name.localeCompare(b.city!.name, 'de')) : rows;
  }, [detail.data, q, sort, cityById]);

  if (traveling && travel) {
    return (
      <div className="space-y-6">
        <PageHeader title={t('travel.title')} />
        <TravelProgress travel={travel} from={cityById(travel.fromCityId)} to={destination} />
      </div>
    );
  }
  if (!player || !city) return null;

  return (
    <div>
      <PageHeader title={t('travel.title')} subtitle={t('travel.subtitle', { city: city.name })} />
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative block sm:w-72">
          <span className="sr-only">{t('travel.search')}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('travel.search')}
            className="h-10 w-full rounded-lg bg-surface-2 pl-9 pr-3 text-sm text-ink ring-1 ring-line/15 placeholder:text-ink-faint focus:outline-none focus:ring-brass/50"
          />
        </label>
        <Tabs
          value={sort}
          onChange={setSort}
          items={[
            { value: 'distance', label: t('travel.sortDistance') },
            { value: 'name', label: t('travel.sortName') },
          ]}
        />
      </div>

      {detail.isError && <ErrorState error={detail.error} onRetry={() => detail.refetch()} />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {detail.isPending && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-36" />)}
        {list.map(({ c, city: dest }, i) => (
          <button
            key={c.toCityId}
            onClick={() => setTarget(c)}
            style={{ animationDelay: `${i * 25}ms` }}
            className="panel group relative animate-fade-up overflow-hidden text-left transition hover:-translate-y-0.5 hover:shadow-glow"
          >
            <div className="relative h-20 overflow-hidden">
              <CityArt
                slug={dest!.slug}
                className="absolute inset-0 transition duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-surface to-transparent" />
              <span className="absolute bottom-2 left-4 font-display text-lg font-bold text-ink">
                {dest!.name}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-2 px-4 pb-4 pt-2 text-xs">
              <div>
                <dt className="label flex items-center gap-1">
                  <ArrowUpDown className="h-3 w-3 rotate-90" aria-hidden />
                  {t('travel.distance')}
                </dt>
                <dd className="num mt-0.5 text-sm text-ink">{formatNumber(c.distanceKm)} km</dd>
              </div>
              <div>
                <dt className="label flex items-center gap-1">
                  <Shield className="h-3 w-3" aria-hidden />
                  {t('stats.police')}
                </dt>
                <dd className="num mt-0.5 text-sm text-ink">{formatPercent(dest!.police)}</dd>
              </div>
            </dl>
            <TravelEventHint events={eventsByCity.get(dest!.slug) ?? []} />
          </button>
        ))}
      </div>

      <TravelDialog target={target} onClose={() => setTarget(null)} />
    </div>
  );
}
