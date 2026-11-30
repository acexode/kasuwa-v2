'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { HelpIcon } from '@kasuwa/ui';
import { dismissTip, tipDismissed } from '@/navigation/shell-prefs';

/** First-time tip, shown once per device after the shell settles. "Don't show tips" is remembered separately. */
export function ShortcutTip({ delayMs = 2500 }: { delayMs?: number }) {
  const t = useTranslations('shell.tip');
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (tipDismissed()) return;
    const id = setTimeout(() => setShow(true), delayMs);
    return () => clearTimeout(id);
  }, [delayMs]);
  if (!show) return null;
  const done = (mode: 'once' | 'never') => { dismissTip(mode); setShow(false); };
  return (
    <div role="status" className="fixed bottom-20 left-4 z-toast flex max-w-sm flex-col gap-2 rounded-menu bg-surface p-3 text-md text-ink shadow-[var(--k-shadow-overlay)] md:bottom-4 md:left-[264px]">
      <span className="flex items-start gap-2">
        <HelpIcon size={16} className="mt-0.5 shrink-0 text-slate-strong" aria-hidden />
        <span>
          <strong className="font-semibold">{t('label')}</strong> {t('press')} <span className="rounded-[5px] border border-divider px-[5px] align-middle font-mono text-[11px] leading-4 text-slate">⌘K</span> {t('body')}
        </span>
      </span>
      <span className="flex gap-3 pl-6 text-base">
        <button type="button" onClick={() => done('once')} className="font-semibold text-jade hover:underline">{t('gotIt')}</button>
        <button type="button" onClick={() => done('never')} className="text-slate hover:underline">{t('never')}</button>
      </span>
    </div>
  );
}
