import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Fish, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useInventory, useLoanShark, useMe } from '@/api/queries';
import {
  isDue,
  isInDebtTrap,
  pickVariant,
  readLastShown,
  writeLastShown,
  type DebtHintVariant,
} from './debtHint';

/**
 * Dezente Notiz unter der Kopfleiste, bei Geld und Konto (T-130, F-ML-11). Kein Banner:
 * Sie erscheint beim Übergang „nicht in der Falle“ → „in der Falle“ (Betreten des Spiels in der Falle zählt
 * als Übergang), ist wegklickbar und erscheint höchstens alle 7 Tage.
 */
export function DebtTrapHint() {
  const { t } = useTranslation();
  const playerId = useMe().data?.id;
  const loanShark = useLoanShark();
  const inventory = useInventory();
  /** Letzter bekannter Zustand; null = noch nicht geprüft */
  const wasInTrap = useRef<boolean | null>(null);
  const [variant, setVariant] = useState<DebtHintVariant | null>(null);

  useEffect(() => {
    if (!playerId || !loanShark.data || !inventory.data) return;
    const inTrap = isInDebtTrap(loanShark.data, inventory.data);
    const entered = inTrap && wasInTrap.current !== true;
    wasInTrap.current = inTrap;
    if (!entered) return;
    const now = Date.now();
    if (!isDue(readLastShown(playerId), now)) return;
    writeLastShown(playerId, now);
    setVariant(pickVariant());
  }, [playerId, loanShark.data, inventory.data]);

  if (!variant || !loanShark.data) return null;
  const close = () => setVariant(null);

  return (
    <aside
      aria-label={t('debtHint.label')}
      className="absolute right-3 top-full z-20 mt-2 w-[min(22rem,calc(100vw-1.5rem))] animate-fade-up rounded-xl border border-line/15 bg-surface-2 p-3 pr-9 text-sm shadow-[0_12px_32px_-8px_rgb(0_0_0/0.8)] lg:right-6"
    >
      {/* Sprechblasen-Spitze Richtung Geld/Konto */}
      <span
        aria-hidden
        className="absolute -top-1.5 right-8 h-3 w-3 rotate-45 border-l border-t border-line/15 bg-surface-2"
      />
      <div className="flex gap-2.5">
        <Fish className="mt-0.5 h-4 w-4 shrink-0 text-brass" aria-hidden />
        <div className="space-y-1.5">
          <p className="text-ink-muted">{t(`debtHint.text${variant}`, { kredithai: loanShark.data.name })}</p>
          <Link
            to="/konto#konto-loeschen"
            onClick={close}
            className="inline-block text-xs font-semibold text-brass underline-offset-2 hover:underline"
          >
            {t('debtHint.toAccount')}
          </Link>
        </div>
      </div>
      <button
        type="button"
        onClick={close}
        aria-label={t('debtHint.close')}
        className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-lg text-ink-faint hover:bg-surface-3 hover:text-ink"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </aside>
  );
}
