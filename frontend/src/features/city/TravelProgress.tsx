import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Car, Flag, HandCoins, Handshake, MapPin, Siren, TrainFront } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { City, Travel, TravelControl } from '@/api/types';
import { qk, useTravelControl } from '@/api/queries';
import { Countdown } from '@/components/ui/Countdown';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { formatMoney, formatPercent } from '@/lib/money';
import { progressBetween } from '@/lib/time';
import { errorMessage } from '@/lib/errors';
import { toast } from '@/stores/toast';
import { useArrivalRefresh } from '@/features/game/useGame';

/** Offene Polizeikontrolle (F-TRV-06): Bestechen aus dem Bargeld oder Kooperieren (Beschlagnahme). */
function ControlPanel({ control }: { control: TravelControl }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const decide = useTravelControl();
  const choose = (decision: 'BRIBE' | 'COOPERATE') =>
    decide.mutate(decision, {
      onSuccess: (r) => {
        const o = r.control.outcome;
        const lost = r.control.confiscated ? formatMoney(r.control.confiscated.cash) : null;
        if (o === 'BRIBED')
          toast.success(
            t('travel.control.bribed'),
            t('travel.control.paid', { amount: formatMoney(r.control.bribePaid) }),
          );
        else
          toast.error(
            t(`travel.control.outcome.${o}`, { defaultValue: t('travel.control.done') }),
            lost ? t('travel.control.lostCash', { amount: lost }) : undefined,
          );
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <div
      role="alertdialog"
      aria-labelledby="control-title"
      className="mt-5 space-y-4 rounded-xl border border-danger/40 bg-danger/5 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 id="control-title" className="flex items-center gap-2 font-display text-lg font-bold text-danger">
          <Siren className="h-5 w-5 animate-pulse-dot" aria-hidden />
          {t('travel.control.title')}
        </h3>
        <div className="text-right text-xs text-ink-muted">
          {t('travel.control.decideIn')}{' '}
          <Countdown
            to={control.decideUntil}
            onDone={() => void qc.invalidateQueries({ queryKey: qk.travel })}
            className="num font-semibold text-danger"
          />
        </div>
      </div>
      <p className="text-sm text-ink-muted">{t('travel.control.text')}</p>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="label">{t('travel.control.cargoValue')}</dt>
          <dd>
            <Money value={control.cargoBaseValue} className="font-semibold text-ink" />
          </dd>
        </div>
        <div>
          <dt className="label">{t('travel.control.carriedCash')}</dt>
          <dd>
            <Money value={control.carriedCash} className="font-semibold text-neon" />
          </dd>
        </div>
        <div>
          <dt className="label">{t('travel.control.bribeCost')}</dt>
          <dd>
            <Money value={control.bribeCost} className="font-semibold text-brass" />
          </dd>
        </div>
        <div>
          <dt className="label">{t('travel.control.bribeChance')}</dt>
          <dd className="num font-semibold text-ink">{formatPercent(control.bribeChance)}</dd>
        </div>
      </dl>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          variant={control.bribePossible ? 'primary' : 'outline'}
          className="flex-1"
          disabled={!control.bribePossible}
          loading={decide.isPending && decide.variables === 'BRIBE'}
          onClick={() => choose('BRIBE')}
        >
          <HandCoins className="h-4 w-4" />
          {t('travel.control.bribe', { amount: formatMoney(control.bribeCost) })}
        </Button>
        <Button
          variant="danger"
          className="flex-1"
          loading={decide.isPending && decide.variables === 'COOPERATE'}
          onClick={() => choose('COOPERATE')}
        >
          <Handshake className="h-4 w-4" />
          {t('travel.control.cooperate')}
        </Button>
      </div>
      {!control.bribePossible && (
        <p className="text-xs text-ink-faint">{t('travel.control.bribeImpossible')}</p>
      )}
      <p className="text-xs text-ink-faint">{t('travel.control.bankSafe')}</p>
    </div>
  );
}

/** Reisefortschritt mit animiertem Fahrzeug, Countdown und ggf. Polizeikontrolle. */
export function TravelProgress({ travel, from, to }: { travel: Travel; from: City | null; to: City | null }) {
  const { t } = useTranslation();
  const onArrive = useArrivalRefresh();
  const open = travel.waitingForControl && travel.control && !travel.control.outcome ? travel.control : null;
  const [p, setP] = useState(() => progressBetween(travel.departedAt, travel.arrivesAt));
  useEffect(() => {
    if (open) return; // Fahrzeug steht während der Kontrolle
    const id = window.setInterval(() => setP(progressBetween(travel.departedAt, travel.arrivesAt)), 250);
    return () => window.clearInterval(id);
  }, [travel.departedAt, travel.arrivesAt, open]);
  const Vehicle = travel.mode === 'TRAIN' ? TrainFront : Car;
  const outcome = travel.control?.outcome;

  return (
    <div
      className={
        open
          ? 'panel overflow-hidden p-5 ring-1 ring-danger/40'
          : 'panel overflow-hidden p-5 ring-1 ring-info/20'
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label text-info">{t('travel.onTheRoad', { city: to?.name ?? '…' })}</p>
          <p className="mt-1 text-sm text-ink-muted">{t('trade.traveling')}</p>
        </div>
        <div className="text-right">
          {open ? (
            <p className="label flex items-center gap-1.5 text-danger">
              <Siren className="h-3.5 w-3.5" aria-hidden />
              {t('travel.control.stopped')}
            </p>
          ) : (
            <>
              <p className="label">{t('travel.arrivesIn')}</p>
              <Countdown
                to={travel.arrivesAt}
                onDone={() => onArrive(to?.name)}
                className="num text-3xl font-bold text-info"
              />
            </>
          )}
        </div>
      </div>
      <div className="relative mt-6 h-10">
        <div className="absolute inset-x-4 top-1/2 h-0.5 -translate-y-1/2 bg-[repeating-linear-gradient(90deg,rgb(var(--ink-faint)/.6)_0_10px,transparent_10px_18px)]" />
        <div
          className="absolute inset-y-0 left-4 top-1/2 h-0.5 -translate-y-1/2 bg-info shadow-[0_0_12px_rgb(var(--info))]"
          style={{ width: `calc((100% - 2rem) * ${p})` }}
        />
        <MapPin className="absolute left-0 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-muted" aria-hidden />
        <Flag className="absolute right-0 top-1/2 h-5 w-5 -translate-y-1/2 text-brass" aria-hidden />
        <Vehicle
          className="absolute top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 text-info drop-shadow-[0_0_8px_rgb(var(--info))] transition-[left] duration-300 ease-linear"
          style={{ left: `calc(1rem + (100% - 2rem) * ${p})` }}
          aria-hidden
        />
        {open && (
          <Siren
            className="absolute top-0 h-5 w-5 -translate-x-1/2 animate-pulse-dot text-danger"
            style={{ left: `calc(1rem + (100% - 2rem) * ${p} + 1.25rem)` }}
            aria-hidden
          />
        )}
      </div>
      <div className="mt-1 flex justify-between text-xs text-ink-muted">
        <span>{from?.name}</span>
        <span>{to?.name}</span>
      </div>
      {open && <ControlPanel control={open} />}
      {!open && outcome && (
        <p className="mt-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-muted ring-1 ring-line/10">
          {t(`travel.control.outcome.${outcome}`, { defaultValue: t('travel.control.done') })}
        </p>
      )}
    </div>
  );
}
