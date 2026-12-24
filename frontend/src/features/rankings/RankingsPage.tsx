import { useState } from 'react';
import { ChevronLeft, ChevronRight, Medal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RankingRow, RankingType } from '@/api/types';
import { useMe, useRanking } from '@/api/queries';
import { RANKING_PAGE } from '@/api/endpoints';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { ErrorState, Skeleton } from '@/components/ui/Feedback';
import { formatMoney, formatNumber } from '@/lib/money';
import { formatRelative } from '@/lib/time';
import { cn } from '@/lib/cn';

const MEDALS = ['text-[#ffd23f]', 'text-[#c9d1d9]', 'text-[#cd7f32]'];

const isMoney = (type: RankingType) => type === 'wealth' || type === 'clans';

function formatValue(type: RankingType, v: string) {
  return isMoney(type) ? formatMoney(v) : formatNumber(Number(v));
}

/** Geldwerte: grün, negativ (Schulden, F-GLB-03/B-14) rot. */
function valueTone(type: RankingType, v: string) {
  if (!isMoney(type)) return 'text-ink';
  return v.trim().startsWith('-') ? 'text-danger' : 'text-neon';
}

function Row({ r, type }: { r: RankingRow; type: RankingType }) {
  const { t } = useTranslation();
  return (
    <li
      className={cn(
        'flex items-center gap-3 px-4 py-3',
        r.isMe && 'bg-brass/10 ring-1 ring-inset ring-brass/30',
      )}
    >
      <span className="num w-8 shrink-0 text-center font-semibold text-ink-muted">
        {r.rank <= 3 ? (
          <Medal className={cn('mx-auto h-5 w-5', MEDALS[r.rank - 1])} aria-label={`Platz ${r.rank}`} />
        ) : (
          r.rank
        )}
      </span>
      {type === 'clans' ? (
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brass/10 text-xs font-bold text-brass ring-1 ring-brass/30">
          {r.tag}
        </span>
      ) : (
        <Avatar name={r.name} size={36} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-ink">
          {r.name}
          {r.isMe && <span className="ml-2 text-xs text-brass">({t('rankings.you')})</span>}
        </span>
        {type !== 'clans' && r.tag && <Badge className="mt-0.5">{r.tag}</Badge>}
        {type !== 'clans' && r.level !== null && type !== 'level' && (
          <span className="ml-2 text-xs text-ink-faint">Level {r.level}</span>
        )}
      </span>
      <span className={cn('num text-right font-semibold', valueTone(type, r.value))}>
        {formatValue(type, r.value)}
      </span>
    </li>
  );
}

export function RankingsPage() {
  const { t } = useTranslation();
  const [type, setType] = useState<RankingType>('wealth');
  const [offset, setOffset] = useState(0);
  const r = useRanking(type, offset);
  const meVisible = r.data?.rows.some((x) => x.isMe);
  const total = r.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / RANKING_PAGE));
  const page = Math.floor(offset / RANKING_PAGE) + 1;
  const myRank = r.data?.me ?? null;
  const hasClan = !!useMe().data?.clanId;
  // Ohne eigenen Platz: kein Clan, oder die Liste ist je Takt zwischengespeichert (T-804) und man ist neu
  const missingText =
    type === 'clans' && !hasClan
      ? t('rankings.noClan')
      : r.data?.updatedAt
        ? t(type === 'clans' ? 'rankings.clanNotYet' : 'rankings.notYet')
        : t('rankings.notListed');
  const changeType = (v: RankingType) => {
    setType(v);
    setOffset(0);
  };

  return (
    <div>
      <PageHeader title={t('rankings.title')} subtitle={t('rankings.subtitle')} />
      <Tabs
        className="mb-5"
        value={type}
        onChange={changeType}
        items={(['wealth', 'reputation', 'level', 'clans'] as const).map((v) => ({
          value: v,
          label: t(`rankings.${v}`),
        }))}
      />

      {r.isError && <ErrorState error={r.error} onRetry={() => r.refetch()} />}
      {r.isPending && <Skeleton className="h-96" />}
      {r.data && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Podium (nur auf der ersten Seite) */}
          <div
            className={cn(
              'order-first grid grid-cols-3 items-end gap-3 lg:order-last lg:col-span-1 lg:self-start',
              offset > 0 && 'hidden lg:grid lg:invisible',
            )}
          >
            {[1, 0, 2].map((i) => {
              const row = r.data.rows[i];
              if (!row) return <div key={i} />;
              return (
                <div key={row.id} className="flex flex-col items-center gap-2 text-center">
                  {type === 'clans' ? (
                    <span className="grid h-12 w-12 place-items-center rounded-xl bg-brass/10 text-sm font-bold text-brass ring-1 ring-brass/30">
                      {row.tag}
                    </span>
                  ) : (
                    <Avatar name={row.name} size={i === 0 ? 56 : 44} />
                  )}
                  <span className="w-full truncate text-xs font-semibold text-ink">{row.name}</span>
                  <div
                    className={cn(
                      'panel grid w-full place-items-center rounded-b-none font-display text-2xl font-bold',
                      i === 0
                        ? 'h-28 text-[#ffd23f] shadow-glow'
                        : i === 1
                          ? 'h-20 text-[#c9d1d9]'
                          : 'h-14 text-[#cd7f32]',
                    )}
                  >
                    {i + 1}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="panel overflow-hidden lg:col-span-2">
            <ul className="divide-y divide-line/5">
              {r.data.rows.map((row) => (
                <Row key={row.id} r={row} type={type} />
              ))}
            </ul>
            {!meVisible && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/10 px-4 py-3 text-xs">
                {myRank ? (
                  <>
                    <span className="text-ink-muted">
                      {t('rankings.myRank', { rank: formatNumber(myRank.rank), total: formatNumber(total) })}
                      {' · '}
                      <span className={cn('num font-semibold', valueTone(type, myRank.value))}>
                        {formatValue(type, myRank.value)}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setOffset(Math.floor((myRank.rank - 1) / RANKING_PAGE) * RANKING_PAGE)}
                    >
                      {t('rankings.toMyPage')}
                    </Button>
                  </>
                ) : (
                  <span className="text-ink-faint">{missingText}</span>
                )}
              </div>
            )}
            {pages > 1 && (
              <nav
                aria-label={t('rankings.title')}
                className="flex items-center justify-between gap-2 border-t border-line/10 px-4 py-2 text-xs text-ink-muted"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={offset === 0 || r.isFetching}
                  onClick={() => setOffset(Math.max(0, offset - RANKING_PAGE))}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden /> {t('rankings.prev')}
                </Button>
                <span className="num">{t('rankings.page', { page, pages })}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page >= pages || r.isFetching}
                  onClick={() => setOffset(offset + RANKING_PAGE)}
                >
                  {t('rankings.next')} <ChevronRight className="h-4 w-4" aria-hidden />
                </Button>
              </nav>
            )}
            {r.data.updatedAt && (
              <p className="border-t border-line/10 px-4 py-2 text-[11px] text-ink-faint">
                {t('rankings.updatedAt', { time: formatRelative(r.data.updatedAt) })}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
