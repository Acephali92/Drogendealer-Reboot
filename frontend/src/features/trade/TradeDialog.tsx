import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { InventoryItem, MarketEntry, TradeSide } from '@/api/types';
import { ApiError } from '@/api/client';
import { useQuote, useTrade } from '@/api/queries';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { NumberStepper } from '@/components/ui/NumberStepper';
import { Tabs } from '@/components/ui/Tabs';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { CommodityImage } from '@/components/ui/GameImages';
import { formatMoney, formatNumber, formatVolume, multiplyMoney, toCents } from '@/lib/money';
import { useDebounced } from '@/lib/useDebounced';
import { errorMessage } from '@/lib/errors';
import { toast } from '@/stores/toast';

interface Props {
  entry: MarketEntry | null;
  initialSide: TradeSide;
  owned: InventoryItem | undefined;
  citySlug: string;
  cityId: string;
  cargo: { used: number; capacity: number; free: number };
  onClose: () => void;
}

/**
 * Handelsdialog (T-106/T-302): exakte Vorschau über GET …/market/quote, „Max“ und Begrenzung vom Server,
 * Order mit expectedTotal; bei 409 PRICE_CHANGED Bestätigung zum neuen Preis.
 */
export function TradeDialog({ entry, initialSide, owned, citySlug, cityId, cargo, onClose }: Props) {
  const { t } = useTranslation();
  const trade = useTrade();
  const [side, setSide] = useState<TradeSide>(initialSide);
  const [qty, setQty] = useState(0);
  const [changedTotal, setChangedTotal] = useState<string | null>(null);
  const debouncedQty = useDebounced(qty, 300);

  useEffect(() => {
    setSide(initialSide);
    setQty(0);
    setChangedTotal(null);
  }, [entry?.commodity.id, initialSide]);
  useEffect(() => setChangedTotal(null), [qty, side]);

  const commodityId = entry?.commodity.id;
  const maxQuote = useQuote({ slug: citySlug, commodityId, side, quantity: 0 });
  const quote = useQuote({ slug: citySlug, commodityId, side, quantity: debouncedQty });

  if (!entry) return null;
  const c = entry.commodity;
  const ownedQty = owned?.quantity ?? 0;
  const max = maxQuote.data?.maxQuantity ?? 0;
  const limitedBy = maxQuote.data?.limitedBy;
  const q = Math.min(qty, max);
  const fresh = debouncedQty === q && quote.data?.quantity === q && !quote.isFetching;
  const data = q > 0 && quote.data?.quantity === q ? quote.data : null;
  const total = data?.total ?? null;
  const volume = q * c.unitVolume;
  const usedAfter = side === 'BUY' ? cargo.used + volume : cargo.used - volume;
  const loan = side === 'SELL' && data?.loanRepayment ? toCents(data.loanRepayment) : 0n;
  const net = total !== null && side === 'SELL' ? toCents(total) - loan : null;
  const profit =
    side === 'SELL' && owned && total !== null ? toCents(total) - multiplyMoney(owned.avgBuyPrice, q) : null;

  const submit = (expectedTotal: string) =>
    trade.mutate(
      { cityId, commodityId: c.id, side, quantity: q, expectedTotal },
      {
        onSuccess: (r) => {
          toast.success(
            t(side === 'BUY' ? 'trade.bought' : 'trade.sold', { qty: formatNumber(q), name: c.name }),
            r.loanRepayment !== '0'
              ? t('trade.loanPaid', { amount: formatMoney(r.loanRepayment) })
              : undefined,
          );
          onClose();
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'PRICE_CHANGED' && typeof e.details?.total === 'string') {
            setChangedTotal(e.details.total);
          } else {
            toast.error(errorMessage(e));
          }
        },
      },
    );

  return (
    <Modal open={!!entry} onClose={onClose} title={c.name}>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <CommodityImage commodity={c} size={52} />
          <div className="min-w-0 flex-1">
            <Tabs
              value={side}
              onChange={(v) => {
                setSide(v);
                setQty(0);
              }}
              items={[
                { value: 'BUY', label: t('trade.buy') },
                { value: 'SELL', label: t('trade.sell'), count: ownedQty },
              ]}
            />
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 rounded-xl bg-bg/60 p-3 text-sm ring-1 ring-line/10">
          <div>
            <dt className="label">{t('trade.referencePrice')}</dt>
            <dd>
              <Money value={entry.referencePrice} className="text-lg font-semibold text-ink" />
              <span className="ml-1 text-xs text-ink-faint">
                {t('trade.perUnitVolume', { v: formatVolume(c.unitVolume) })}
              </span>
            </dd>
          </div>
          <div>
            <dt className="label">{side === 'BUY' ? t('trade.stock') : t('trade.owned')}</dt>
            <dd className="num text-lg font-semibold text-ink">
              {formatNumber(side === 'BUY' ? Math.floor(maxQuote.data?.stock ?? entry.stock) : ownedQty)}
            </dd>
          </div>
        </dl>

        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="label">{t('trade.quantity')}</span>
            <span className="text-right text-xs text-ink-faint">
              {t('trade.max')}: <span className="num">{maxQuote.isPending ? '…' : formatNumber(max)}</span>
              {limitedBy && <> · {t('trade.limits', { reason: t(`trade.limitBy.${limitedBy}`) })}</>}
            </span>
          </div>
          <NumberStepper value={q} onChange={setQty} max={max} label={t('trade.quantity')} />
        </div>

        <div className="space-y-2 rounded-xl bg-surface-2 p-4 ring-1 ring-line/10">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-ink-muted">
              {side === 'BUY' ? t('trade.cost') : t('trade.revenue')}
            </span>
            <span className="flex items-center gap-2">
              {q > 0 && !fresh && <Loader2 className="h-4 w-4 animate-spin text-ink-faint" aria-label="…" />}
              <Money
                value={total}
                className={side === 'BUY' ? 'text-xl font-bold text-ink' : 'text-xl font-bold text-neon'}
              />
            </span>
          </div>
          {data?.unitPrice && (
            <p className="text-right text-xs text-ink-faint">
              {t('trade.unitPrice', { price: formatMoney(data.unitPrice) })} ·{' '}
              {t('trade.spreadIncluded', { pct: Math.round(data.spread * 1000) / 10 })}
            </p>
          )}
          {side === 'BUY' && data?.payment && toCents(data.payment.bank) > 0n && (
            <p className="rounded-lg bg-info/5 px-3 py-2 text-xs text-ink-muted ring-1 ring-info/20">
              {t('trade.paymentSplit', {
                cash: formatMoney(data.payment.cash),
                bank: formatMoney(data.payment.bank),
              })}
            </p>
          )}
          {side === 'SELL' && loan > 0n && net !== null && (
            <div className="space-y-1 rounded-lg bg-warn/5 px-3 py-2 text-xs ring-1 ring-warn/20">
              <div className="flex justify-between text-ink-muted">
                <span>{t('trade.loanShare')}</span>
                <Money value={-loan} className="text-danger" />
              </div>
              <div className="flex justify-between font-semibold text-ink">
                <span>{t('trade.netCash')}</span>
                <Money value={net} className="text-neon" />
              </div>
            </div>
          )}
          {profit !== null && q > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink-muted">{t('trade.profit')}</span>
              <Money value={profit} signed colored className="font-semibold" />
            </div>
          )}
          <div className="pt-1">
            <div className="mb-1 flex justify-between text-xs text-ink-faint">
              <span>{t('stats.cargo')}</span>
              <span className="num">
                {formatVolume(usedAfter)} / {formatVolume(cargo.capacity)}
              </span>
            </div>
            <ProgressBar value={usedAfter / Math.max(1, cargo.capacity)} tone="auto" />
          </div>
        </div>

        {quote.isError && q > 0 && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(quote.error)}
          </p>
        )}

        {changedTotal ? (
          <div role="alert" className="space-y-3 rounded-xl border border-warn/40 bg-warn/5 p-4">
            <p className="flex items-start gap-2 text-sm text-ink">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
              {t('trade.priceChanged', { total: formatMoney(changedTotal) })}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" className="flex-1" onClick={() => setChangedTotal(null)}>
                {t('app.cancel')}
              </Button>
              <Button
                variant={side === 'BUY' ? 'primary' : 'neon'}
                className="flex-1"
                loading={trade.isPending}
                onClick={() => submit(changedTotal)}
              >
                {t('trade.acceptNewPrice')}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant={side === 'BUY' ? 'primary' : 'neon'}
            size="lg"
            className="w-full"
            disabled={q <= 0 || !fresh || total === null}
            loading={trade.isPending}
            onClick={() => total && submit(total)}
          >
            {t(side === 'BUY' ? 'trade.confirmBuy' : 'trade.confirmSell', { qty: formatNumber(q) })}
          </Button>
        )}
      </div>
    </Modal>
  );
}
