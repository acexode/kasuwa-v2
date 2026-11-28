'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@kasuwa/ui';
import { OPEN_CONNECTION_EVENT } from './indicator';
import { useOnline, useQueueStatus } from './offline-api';

/** Mobile only: whether the quiet status line above the tab bar is showing (offline, or changes waiting). */
export function useOfflineLine() {
  const online = useOnline();
  const { pending, conflicts } = useQueueStatus();
  const waiting = pending + conflicts;
  return { online, waiting, conflicts, visible: !online || waiting > 0 };
}

/** One quiet line above the tab bar: offline is a normal state, not an error. Details opens the connection panel. */
export function OfflineStatusLine({ className }: { className?: string }) {
  const t = useTranslations('offline');
  const { online, waiting, conflicts, visible } = useOfflineLine();
  if (!visible) return null;
  const text = !online ? (waiting ? `${t('offline')} · ${t('pending', { count: waiting })}` : t('offline')) : t('pending', { count: waiting });
  return (
    <div role="status" className={cn('flex h-[30px] items-center gap-2 border-t border-ring bg-surface-sunken px-4 text-[12.5px] text-slate-strong', className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', conflicts ? 'bg-status-critical' : 'bg-slate')} />
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_CONNECTION_EVENT))} className="font-semibold text-jade-text outline-none focus-visible:underline">{t('statusDetails')}</button>
    </div>
  );
}
