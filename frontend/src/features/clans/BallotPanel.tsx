import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gavel, Vote } from 'lucide-react';
import { clanApi } from '@/api/endpoints';
import { DEFAULT_TICK_MS } from '@/api/adapters';
import { useBallotAction, useClanBallot, useWorldClock } from '@/api/queries';
import type { ClanDetail, ClanRole, LastBallot, OpenBallot } from '@/api/types';
import { Panel } from '@/components/ui/Panel';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Modal } from '@/components/ui/Modal';
import { ErrorState, Skeleton } from '@/components/ui/Feedback';
import { showError } from '@/lib/errors';
import { formatClock, formatDuration, formatRelative } from '@/lib/time';
import { cn } from '@/lib/cn';
import { toast } from '@/stores/toast';
import { ROLE_ICON, ROLE_ORDER, ROLE_TONE } from './roles';

/** Hinweis oben auf der Clan-Seite, solange abgestimmt wird (T-309). */
export function BallotBanner({ ballot }: { ballot: NonNullable<ClanDetail['ballot']> }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-xl bg-brass/10 px-4 py-3 text-sm text-brass ring-1 ring-brass/30"
    >
      <Vote className="h-5 w-5 shrink-0" aria-hidden />
      <span>{t(`clans.ballot.banner${ballot.kind}`, { when: formatRelative(ballot.closesAt) })}</span>
    </div>
  );
}

/**
 * Wahl des Paten und Misstrauensvotum (T-309, F-CLN-08/09). Nur für Mitglieder. Zwischenstände gibt es
 * bewusst nicht; Stimmenzahlen zeigt erst die letzte beendete Abstimmung.
 */
export function BallotPanel({ clanId, myRole }: { clanId: string; myRole: ClanRole }) {
  const { t } = useTranslation();
  const data = useClanBallot(clanId, true);
  const [confirm, setConfirm] = useState<'motion' | 'resign' | null>(null);
  const motion = useBallotAction(clanId, () => clanApi.noConfidence(clanId));
  const resign = useBallotAction(clanId, () => clanApi.resign(clanId));

  if (data.isPending) return <Skeleton className="h-48" />;
  if (data.isError) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  const { ballot, last } = data.data;
  const canMotion = !ballot && myRole !== 'GODFATHER' && ROLE_ORDER[myRole] <= ROLE_ORDER.CAPO;
  const canResign = !ballot && myRole === 'GODFATHER';

  const run = (kind: 'motion' | 'resign') =>
    (kind === 'motion' ? motion : resign).mutate(undefined, {
      onSuccess: () => {
        toast.info(t(kind === 'motion' ? 'clans.ballot.motionStarted' : 'clans.ballot.resigned'));
        setConfirm(null);
      },
      onError: (e) => {
        setConfirm(null);
        showError(e);
      },
    });

  return (
    <Panel title={t('clans.ballot.title')} icon={<Gavel className="h-4 w-4" />}>
      <div className="space-y-5">
        {ballot ? <OpenBallotView clanId={clanId} ballot={ballot} /> : null}
        {last && <LastBallotView last={last} divider={!!ballot} />}
        {!ballot && !last && <p className="text-sm text-ink-faint">—</p>}
        {(canMotion || canResign) && (
          <div className="flex flex-wrap gap-2 border-t border-line/10 pt-4">
            {canMotion && (
              <Button variant="outline" size="sm" onClick={() => setConfirm('motion')}>
                {t('clans.ballot.motion')}
              </Button>
            )}
            {canResign && (
              <Button variant="danger" size="sm" onClick={() => setConfirm('resign')}>
                {t('clans.ballot.resign')}
              </Button>
            )}
          </div>
        )}
      </div>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={t(confirm === 'resign' ? 'clans.ballot.resign' : 'clans.ballot.motion')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              variant={confirm === 'resign' ? 'danger' : 'primary'}
              loading={motion.isPending || resign.isPending}
              onClick={() => confirm && run(confirm)}
            >
              {t(confirm === 'resign' ? 'clans.ballot.resign' : 'clans.ballot.motion')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">
          {t(confirm === 'resign' ? 'clans.ballot.resignConfirm' : 'clans.ballot.motionConfirm')}
        </p>
      </Modal>
    </Panel>
  );
}

function OpenBallotView({ clanId, ballot }: { clanId: string; ballot: OpenBallot }) {
  const { t } = useTranslation();
  const tickMs = useWorldClock().data?.tickMs ?? DEFAULT_TICK_MS;
  const vote = useBallotAction(clanId, (body: { candidateId: string } | { approve: boolean }) =>
    clanApi.vote(clanId, body),
  );
  const mine = ballot.myVote;
  const myCandidate = mine && 'candidateId' in mine ? mine.candidateId : null;
  const myApprove = mine && 'approve' in mine ? mine.approve : null;
  const [pick, setPick] = useState<string | null>(myCandidate);
  const send = (body: { candidateId: string } | { approve: boolean }) =>
    vote.mutate(body, {
      onSuccess: () => toast.success(t('clans.ballot.voted')),
      onError: (e) => showError(e),
    });
  const tenure = (ticks: number) => {
    const s = (ticks * tickMs) / 1000;
    return s >= 86_400 ? t('clans.ballot.days', { count: Math.floor(s / 86_400) }) : formatDuration(s);
  };
  const nameOf = (id: string) => ballot.candidates.find((c) => c.player.id === id)?.player.name ?? '—';

  return (
    <div className="space-y-3">
      <div>
        <p className="font-display text-base font-semibold text-ink">
          {t(`clans.ballot.kind${ballot.kind}`)}
        </p>
        <p className="text-sm text-ink-muted">
          {t(`clans.ballot.trigger.${ballot.trigger}`, { defaultValue: '' })}{' '}
          {t('clans.ballot.ends', {
            when: formatRelative(ballot.closesAt),
            time: formatClock(ballot.closesAt),
          })}
        </p>
      </div>

      {!ballot.eligible && (
        <p className="rounded-lg bg-surface-3 px-3 py-2 text-sm text-ink-muted">
          {t('clans.ballot.notEligible')}
        </p>
      )}

      {ballot.kind === 'ELECTION' ? (
        <fieldset disabled={!ballot.eligible || vote.isPending}>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-faint">
            {t('clans.ballot.candidates')}
          </legend>
          <ul className="space-y-1">
            {ballot.candidates.map((c) => (
              <li key={c.player.id}>
                <label
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 ring-1 transition',
                    pick === c.player.id ? 'bg-brass/10 ring-brass/40' : 'ring-transparent',
                    ballot.eligible && 'cursor-pointer hover:bg-surface-3',
                  )}
                >
                  {ballot.eligible && (
                    <input
                      type="radio"
                      name={`ballot-${ballot.id}`}
                      className="h-4 w-4 accent-[rgb(var(--brass))]"
                      checked={pick === c.player.id}
                      onChange={() => setPick(c.player.id)}
                    />
                  )}
                  <Avatar name={c.player.name} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">{c.player.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint">
                      <Badge tone={ROLE_TONE[c.rank]}>
                        {ROLE_ICON[c.rank]}
                        {t(`clans.roles.${c.rank}`)}
                      </Badge>
                      {t('clans.ballot.tenure', { duration: tenure(c.tenureTicks) })}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {ballot.eligible && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-ink-muted">
                {myCandidate ? t('clans.ballot.myVote', { name: nameOf(myCandidate) }) : ''}
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={!pick || pick === myCandidate}
                loading={vote.isPending}
                onClick={() => pick && send({ candidateId: pick })}
              >
                {myCandidate ? t('clans.ballot.changeVote') : t('clans.ballot.vote')}
              </Button>
            </div>
          )}
        </fieldset>
      ) : (
        ballot.eligible && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <Button
                variant={myApprove === true ? 'danger' : 'outline'}
                size="sm"
                aria-pressed={myApprove === true}
                disabled={vote.isPending}
                onClick={() => send({ approve: true })}
              >
                {t('clans.ballot.yes')}
              </Button>
              <Button
                variant={myApprove === false ? 'neon' : 'outline'}
                size="sm"
                aria-pressed={myApprove === false}
                disabled={vote.isPending}
                onClick={() => send({ approve: false })}
              >
                {t('clans.ballot.no')}
              </Button>
            </div>
            {myApprove !== null && (
              <p className="text-sm text-ink-muted">
                {t('clans.ballot.myApprove', {
                  choice: t(myApprove ? 'clans.ballot.choiceYes' : 'clans.ballot.choiceNo'),
                })}
              </p>
            )}
          </div>
        )
      )}
      <p className="text-xs text-ink-faint">{t('clans.ballot.secret')}</p>
    </div>
  );
}

function LastBallotView({ last, divider }: { last: LastBallot; divider: boolean }) {
  const { t } = useTranslation();
  if (last.kind === 'NO_CONFIDENCE') {
    return (
      <div className={cn(divider && 'border-t border-line/10 pt-4')}>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-faint">
          {t('clans.ballot.last')}
        </p>
        <p className="text-sm text-ink">
          {t(last.passed ? 'clans.ballot.ncPassed' : 'clans.ballot.ncFailed', {
            yes: last.yes,
            eligible: last.eligible,
            needed: last.needed,
          })}
        </p>
      </div>
    );
  }
  const max = Math.max(1, ...last.results.map((r) => r.votes));
  return (
    <div className={cn(divider && 'border-t border-line/10 pt-4')}>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-faint">
        {t('clans.ballot.last')}
      </p>
      <p className="text-sm font-semibold text-ink">{t('clans.ballot.winner', { name: last.winner.name })}</p>
      <p className="text-xs text-ink-faint">
        {t(`clans.ballot.resolution.${last.resolution}`, { defaultValue: '' })}
      </p>
      {last.results.length > 0 && (
        <ul className="mt-3 space-y-2">
          {last.results.map((r) => (
            <li key={r.player.id} className="text-sm">
              <div className="flex justify-between gap-2">
                <span className={cn('truncate', r.droppedOut ? 'text-ink-faint line-through' : 'text-ink')}>
                  {r.player.name}
                  {r.droppedOut && (
                    <span className="ml-1 no-underline">({t('clans.ballot.droppedOut')})</span>
                  )}
                </span>
                <span className="num shrink-0 text-ink-muted">
                  {t('clans.ballot.votes', { count: r.votes })}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                <div
                  className={cn(
                    'h-full rounded-full',
                    r.player.id === last.winner.id ? 'bg-brass' : 'bg-line/30',
                  )}
                  style={{ width: `${(r.votes / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
