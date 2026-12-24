import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { qk, useAnswerCheckpoint, useCheckpoint, useMe } from '@/api/queries';
import type { Checkpoint } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Tabs } from '@/components/ui/Tabs';
import { Skeleton } from '@/components/ui/Feedback';
import { cn } from '@/lib/cn';
import { useCountdown } from '@/lib/useCountdown';
import { useCheckpointStore } from '@/stores/checkpoint';
import { toast } from '@/stores/toast';

type Mode = 'cards' | 'text';

/**
 * Türsteher-Kontrolle (T-806, F-FAIR-07). Erscheint bei offener Kontrolle (`me.checkpoint`) oder sobald ein
 * Spielzug mit 428 zurückkommt. Die Textliste ist gleichwertig und jederzeit sichtbar wählbar, weil die
 * Bildkarten bewusst keinen Alt-Text haben. Laufende Reisen und der Takt laufen weiter.
 */
export function CheckpointDialog() {
  const me = useMe().data;
  const { requestedId, dismissedId, dismiss } = useCheckpointStore();
  const openId =
    requestedId ?? (me?.checkpoint && me.checkpoint.id !== dismissedId ? me.checkpoint.id : null);
  // Auch nach Bestehen als erledigt merken: bis `me` neu geladen ist, steht die Kontrolle dort noch
  const close = useCallback(() => openId && dismiss(openId), [openId, dismiss]);
  if (!openId) return null;
  return <CheckpointModal key={openId} onClose={close} onDone={close} />;
}

function CheckpointModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const task = useCheckpoint(true);
  const answer = useAnswerCheckpoint();
  const [mode, setMode] = useState<Mode>('cards');
  const [picked, setPicked] = useState<{ cards: string[]; text: string[] }>({ cards: [], text: [] });
  const [retryAt, setRetryAt] = useState<string | null>(null);
  const [message, setMessage] = useState<'wrong' | 'wait' | 'expired' | null>(null);

  const reload = useCallback(() => {
    setRetryAt(null);
    setMessage(null);
    setPicked({ cards: [], text: [] });
    void qc.invalidateQueries({ queryKey: qk.checkpoint });
  }, [qc]);
  const left = useCountdown(retryAt, reload);
  const waiting = retryAt !== null && left > 0;

  // Keine offene Kontrolle mehr (404): Dialog schließen und Spielerdaten auffrischen
  useEffect(() => {
    if (task.isSuccess && task.data === null) {
      void qc.invalidateQueries({ queryKey: qk.me });
      onDone();
    }
  }, [task.isSuccess, task.data, qc, onDone]);

  const current = mode === 'cards' ? picked.cards : picked.text;
  const toggle = (id: string) =>
    setPicked((p) => {
      const key = mode === 'cards' ? 'cards' : 'text';
      const list = p[key];
      return { ...p, [key]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] };
    });

  const submit = (c: Checkpoint) => {
    const body = mode === 'cards' ? { cardIds: picked.cards } : { optionIds: picked.text };
    answer.mutate(
      { id: c.id, answer: body },
      {
        onSuccess: (r) => {
          if (r.ok) {
            toast.success(t('checkpoint.passed'));
            qc.removeQueries({ queryKey: qk.checkpoint });
            onDone();
          } else {
            setMessage('wrong');
            setRetryAt(r.retryAt);
          }
        },
        onError: (e) => {
          if (e instanceof ApiError && e.status === 410) setMessage('expired');
          else if (e instanceof ApiError && e.status === 409 && e.retryAfterSeconds) {
            setMessage('wait');
            setRetryAt(new Date(Date.now() + e.retryAfterSeconds * 1000).toISOString());
          } else toast.error(t('checkpoint.loadError'));
        },
      },
    );
  };

  const c = task.data;
  return (
    <Modal
      open
      onClose={onClose}
      title={t('checkpoint.title')}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('checkpoint.later')}
          </Button>
          {message === 'expired' ? null : waiting ? (
            <Button disabled>{t('app.retryIn', { seconds: left })}</Button>
          ) : (
            <Button onClick={() => c && submit(c)} disabled={!c || current.length === 0 || answer.isPending}>
              {t('checkpoint.submit')}
            </Button>
          )}
        </>
      }
    >
      <p className="text-sm text-ink-muted">{t('checkpoint.intro')}</p>

      <div className="mt-4 space-y-2">
        <Tabs<Mode>
          label={t('checkpoint.modeLabel')}
          value={mode}
          onChange={setMode}
          items={[
            { value: 'cards', label: t('checkpoint.modeCards') },
            { value: 'text', label: t('checkpoint.modeText') },
          ]}
        />
        <p className="text-xs text-ink-faint">{t('checkpoint.modeHint')}</p>
      </div>

      <div className="mt-4" aria-live="polite">
        {message && message !== 'expired' && waiting && (
          <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn ring-1 ring-warn/30">
            {t(message === 'wrong' ? 'checkpoint.wrong' : 'checkpoint.wait', { seconds: left })}
          </p>
        )}
        {message === 'expired' && (
          <p className="rounded-lg bg-surface-3 px-3 py-2 text-sm text-ink-muted">
            {t('checkpoint.expired')}
          </p>
        )}
      </div>

      {task.isPending && <Skeleton className="mt-4 h-56" />}
      {task.isError && <p className="mt-4 text-sm text-danger">{t('checkpoint.loadError')}</p>}
      {c && message !== 'expired' && (
        <fieldset className="mt-4" disabled={waiting}>
          <legend className="font-display text-base font-semibold text-ink">{c.prompt}</legend>
          {mode === 'cards' ? (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {c.cards.map((card, i) => {
                const on = picked.cards.includes(card.id);
                return (
                  <button
                    key={card.id}
                    type="button"
                    aria-pressed={on}
                    aria-label={t('checkpoint.card', { n: i + 1 })}
                    onClick={() => toggle(card.id)}
                    className={cn(
                      'aspect-square overflow-hidden rounded-xl bg-surface-3 ring-2 transition',
                      on ? 'ring-brass shadow-glow' : 'ring-line/10 hover:ring-line/30',
                      'disabled:opacity-50',
                    )}
                  >
                    {/* Bewusst ohne Alt-Text (Vertrag T-806); die Textliste ist die gleichwertige Alternative */}
                    <img
                      src={card.imageUrl}
                      alt=""
                      className="h-full w-full object-contain p-2"
                      draggable={false}
                    />
                  </button>
                );
              })}
            </div>
          ) : (
            <ul className="mt-3 grid gap-1 sm:grid-cols-2">
              {c.textOptions.map((o) => (
                <li key={o.id}>
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[rgb(var(--brass))]"
                      checked={picked.text.includes(o.id)}
                      onChange={() => toggle(o.id)}
                    />
                    <span className="text-sm text-ink">{o.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-ink-faint">{t('checkpoint.selected', { count: current.length })}</p>
        </fieldset>
      )}
    </Modal>
  );
}
