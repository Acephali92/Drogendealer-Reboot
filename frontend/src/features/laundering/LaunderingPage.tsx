import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  CircleCheck,
  CircleX,
  Dices,
  HandCoins,
  Landmark,
  Lock,
  Timer,
  Wallet,
  WashingMachine,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LaunderResult, LaunderingTier, LoanShark } from '@/api/types';
import { qk, useLaunder, useLaundering, useLoanShark, useTakeLoan } from '@/api/queries';
import { useGame } from '@/features/game/useGame';
import { PageHeader } from '@/components/layout/PageHeader';
import { Panel } from '@/components/ui/Panel';
import { StatTile } from '@/components/ui/StatTile';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { NumberStepper } from '@/components/ui/NumberStepper';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { ErrorState, Skeleton } from '@/components/ui/Feedback';
import { useCountdown } from '@/lib/useCountdown';
import { formatCountdown } from '@/lib/time';
import { formatMoney, formatNumber, toCents } from '@/lib/money';
import { errorMessage } from '@/lib/errors';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';
import { estimateCredit, eurosToCents, maxLaunderEuros, pct } from './amount';

function TierCard({ tier, cash, disabled }: { tier: LaunderingTier; cash: string; disabled: boolean }) {
  const { t } = useTranslation();
  const launder = useLaunder();
  const [euros, setEuros] = useState(0);
  const [last, setLast] = useState<LaunderResult | null>(null);
  const max = maxLaunderEuros(cash, tier.remainingToday);
  const minEuros = Number(toCents(tier.minAmount) / 100n);
  const amount = eurosToCents(Math.min(euros, max));
  const cap = toCents(tier.dailyCap);
  const used = toCents(tier.usedToday);
  const gamble = tier.rate === null;
  const tooSmall = minEuros > 0 && Math.min(euros, max) < minEuros;
  const capReached = toCents(tier.remainingToday) <= 0n;

  const submit = () =>
    launder.mutate(
      { tier: tier.key, amount },
      {
        onSuccess: (r) => {
          setLast(r);
          setEuros(0);
          toast.success(
            t('laundering.result', {
              accepted: formatMoney(r.accepted),
              credit: formatMoney(r.credit),
              rate: pct(r.rate),
            }),
            r.accepted !== r.requested ? t('laundering.cut') : undefined,
          );
          if (r.finanzen.levelUp) toast.info(t('laundering.levelUp', { n: r.finanzen.level }));
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <article className={cn('panel relative overflow-hidden animate-fade-up', !tier.unlocked && 'opacity-70')}>
      <header className="panel-header">
        <div className="flex min-w-0 items-start gap-2">
          <Badge tone={tier.unlocked ? 'brass' : 'neutral'} className="mt-0.5">
            {t('laundering.tier', { n: tier.tier })}
          </Badge>
          <h2 className="font-display font-semibold leading-snug text-ink">{tier.name}</h2>
        </div>
        {gamble ? <Dices className="h-4 w-4 text-warn" aria-hidden /> : null}
      </header>
      <div className="space-y-4 p-4">
        <p className="text-sm text-ink-muted">
          {gamble
            ? t('laundering.rateRange', { min: pct(tier.rateMin ?? 0), max: pct(tier.rateMax ?? 1) })
            : t('laundering.rateFixed', { pct: pct(tier.rate ?? 0) })}
        </p>

        {!tier.unlocked ? (
          <p className="flex items-center gap-2 rounded-lg bg-surface-2 p-3 text-sm text-ink-muted ring-1 ring-line/10">
            <Lock className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden />
            {t('laundering.locked', { n: tier.minLevel })}
          </p>
        ) : (
          <>
            <div>
              <div className="mb-1 flex justify-between text-xs text-ink-faint">
                <span>{t('laundering.usedToday')}</span>
                <span className="num">
                  {formatMoney(used)} / {formatMoney(cap)}
                </span>
              </div>
              <ProgressBar value={cap > 0n ? Number(used) / Number(cap) : 1} tone="auto" />
              {minEuros > 0 && (
                <p className="mt-2 text-xs text-ink-faint">
                  {t('laundering.minAmount')}: <Money value={tier.minAmount} />
                </p>
              )}
            </div>

            {capReached ? (
              <p className="text-sm text-warn">{t('laundering.capReached')}</p>
            ) : (
              <>
                <NumberStepper
                  value={Math.min(euros, max)}
                  onChange={setEuros}
                  max={max}
                  label={t('laundering.amount')}
                />
                <div className="flex items-center justify-between rounded-xl bg-surface-2 p-3 text-sm ring-1 ring-line/10">
                  <span className="text-ink-muted">{t('laundering.estimate')}</span>
                  {gamble ? (
                    <span className="num text-ink">
                      {formatMoney(estimateCredit(amount, tier.rateMin ?? 0))} –{' '}
                      {formatMoney(estimateCredit(amount, tier.rateMax ?? 1))}
                    </span>
                  ) : (
                    <Money
                      value={estimateCredit(amount, tier.rate ?? 0)}
                      className="font-semibold text-info"
                    />
                  )}
                </div>
                {tooSmall && euros > 0 && (
                  <p className="text-xs text-danger">{t('errors.BELOW_MIN_AMOUNT')}</p>
                )}
                <Button
                  variant="primary"
                  className="w-full"
                  disabled={disabled || euros <= 0 || max <= 0 || tooSmall}
                  loading={launder.isPending}
                  onClick={submit}
                >
                  {gamble ? <Dices className="h-4 w-4" /> : <WashingMachine className="h-4 w-4" />}
                  {gamble ? t('laundering.gamble') : t('laundering.submit')}
                </Button>
              </>
            )}

            {last && (
              <p className="text-xs text-ink-faint" aria-live="polite">
                {t('laundering.last', {
                  accepted: formatMoney(last.accepted),
                  rate: pct(last.rate),
                  credit: formatMoney(last.credit),
                })}
              </p>
            )}
          </>
        )}
      </div>
    </article>
  );
}

function Condition({ ok, label }: { ok: boolean; label: string }) {
  const { t } = useTranslation();
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok ? (
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-neon" aria-label={t('laundering.condOk')} />
      ) : (
        <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-label={t('laundering.condMissing')} />
      )}
      <span className={ok ? 'text-ink-muted' : 'text-ink'}>{label}</span>
    </li>
  );
}

function LoanSharkPanel({ shark, disabled }: { shark: LoanShark; disabled: boolean }) {
  const { t } = useTranslation();
  const take = useTakeLoan();
  const c = shark.conditions;
  const loan = shark.openLoan;
  return (
    <Panel title={t('laundering.loanTitle', { name: shark.name })} icon={<HandCoins className="h-4 w-4" />}>
      {loan ? (
        <div className="space-y-3 text-sm">
          <p className="text-ink-muted">{t('laundering.loanOpen')}</p>
          <div>
            <div className="mb-1 flex justify-between text-xs text-ink-faint">
              <span>{t('laundering.loanOutstanding')}</span>
              <span className="num">
                {formatMoney(loan.outstanding)} / {formatMoney(loan.repayTotal)}
              </span>
            </div>
            <ProgressBar
              value={1 - Number(toCents(loan.outstanding)) / Math.max(1, Number(toCents(loan.repayTotal)))}
              tone="neon"
            />
          </div>
          <p className="text-xs text-ink-faint">
            {t('laundering.loanRepay', { pct: pct(shark.repaymentRate) })}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            {t('laundering.loanOffer', {
              amount: formatMoney(shark.amount),
              repay: formatMoney(shark.repayTotal),
            })}{' '}
            {t('laundering.loanRepay', { pct: pct(shark.repaymentRate) })}
          </p>
          <ul className="space-y-1.5">
            <Condition
              ok={c.vehicles.ok}
              label={t('laundering.condVehicles', { max: c.vehicles.max, current: c.vehicles.current })}
            />
            <Condition
              ok={c.weapons.ok}
              label={t('laundering.condWeapons', { max: c.weapons.max, current: c.weapons.current })}
            />
            <Condition
              ok={c.assets.ok}
              label={t('laundering.condAssets', {
                max: formatMoney(c.assets.maxExclusive),
                current: formatMoney(c.assets.current),
              })}
            />
            <Condition ok={c.noOpenLoan.ok} label={t('laundering.condNoLoan')} />
            {c.inCity && <Condition ok={c.inCity.ok} label={t('laundering.condInCity')} />}
          </ul>
          {!shark.eligible && <p className="text-xs text-ink-faint">{t('laundering.loanNotEligible')}</p>}
          <Button
            variant={shark.eligible ? 'primary' : 'outline'}
            className="w-full"
            disabled={!shark.eligible || disabled}
            loading={take.isPending}
            onClick={() =>
              take.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(t('laundering.loanTaken', { amount: formatMoney(r.loan.principal) })),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            <HandCoins className="h-4 w-4" />
            {t('laundering.loanTake')}
          </Button>
        </div>
      )}
    </Panel>
  );
}

export function LaunderingPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { player, traveling } = useGame();
  const data = useLaundering();
  const shark = useLoanShark();
  const left = useCountdown(
    data.data?.nextDayAt,
    () => void qc.invalidateQueries({ queryKey: qk.laundering }),
  );

  if (!player) return null;
  if (data.isError) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  const d = data.data;
  const fin = d?.finanzen;

  return (
    <div className="space-y-6">
      <PageHeader title={t('laundering.title')} subtitle={t('laundering.subtitle')} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={t('stats.cash')}
          value={formatMoney(d?.cash ?? player.cash)}
          tone="neon"
          icon={<Wallet className="h-4 w-4" />}
          hint={t('stats.cashHint')}
        />
        <StatTile
          label={t('stats.bank')}
          value={formatMoney(d?.bank ?? player.bank)}
          icon={<Landmark className="h-4 w-4" />}
          hint={t('stats.bankHint')}
        />
        <StatTile
          label={t('laundering.finanzen')}
          value={fin ? fin.level : '—'}
          tone="brass"
          hint={
            fin &&
            (fin.xpForNextLevel !== null ? (
              <div className="space-y-1">
                <ProgressBar value={fin.xp / Math.max(1, fin.xpForNextLevel)} size="xs" />
                <span className="num">
                  {formatNumber(fin.xp)} / {formatNumber(fin.xpForNextLevel)} XP
                </span>
              </div>
            ) : (
              t('laundering.maxLevel')
            ))
          }
        />
        <StatTile
          label={t('laundering.newDay')}
          value={d ? formatCountdown(left) : '—'}
          icon={<Timer className="h-4 w-4" />}
          hint={d ? t('laundering.day', { n: d.day }) : undefined}
        />
      </div>

      {traveling && (
        <p className="rounded-xl border border-info/30 bg-info/5 p-4 text-sm text-ink-muted">
          {t('laundering.traveling')}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="grid gap-4 md:grid-cols-2 xl:col-span-2">
          {data.isPending && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-64" />)}
          {d?.tiers.map((tier) => <TierCard key={tier.key} tier={tier} cash={d.cash} disabled={traveling} />)}
        </div>
        <div>
          {shark.isPending ? (
            <Skeleton className="h-64" />
          ) : shark.isError ? (
            <ErrorState error={shark.error} onRetry={() => shark.refetch()} />
          ) : (
            shark.data && <LoanSharkPanel shark={shark.data} disabled={traveling} />
          )}
        </div>
      </div>
    </div>
  );
}
