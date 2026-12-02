'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Popover, Switch, toast, OfflineIcon } from '@kasuwa/ui';
import { applyLowBandwidth, setLowBandwidth, useLowBandwidth } from './low-bandwidth';
import { discardQueued, overwriteQueued, syncNow, useOnline, useQueueStatus } from './offline-api';
import { registerServiceWorker } from './register-sw';
import { canReview, ConflictScreen } from './conflict-screen';
import type { QueuedWrite } from './queue';

/**
 * Topbar status: connection state, writes waiting to sync, conflicts to resolve, and the low-bandwidth switch.
 * It also registers the service worker and replays the queue whenever the connection returns.
 */
export const OPEN_CONNECTION_EVENT = 'kasuwa:open-connection';

export function OfflineIndicator() {
  const t = useTranslations('offline');
  const online = useOnline();
  const low = useLowBandwidth();
  const { pending, conflicts, jobs, refresh } = useQueueStatus();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [reviewing, setReviewing] = useState<QueuedWrite | null>(null);
  useEffect(() => {
    const h = () => setOpen(true);
    window.addEventListener(OPEN_CONNECTION_EVENT, h);
    return () => window.removeEventListener(OPEN_CONNECTION_EVENT, h);
  }, []);

  useEffect(() => { applyLowBandwidth(); registerServiceWorker(); }, []);

  const sync = async () => {
    setBusy(true);
    try {
      const r = await syncNow();
      refresh();
      if (r.sent) toast({ title: t('synced', { count: r.sent }), variant: 'success' });
      if (r.conflicts) toast({ title: t('conflictsFound', { count: r.conflicts }), variant: 'error' });
    } finally {
      setBusy(false);
    }
  };
  // replay whenever the connection (re)appears; `sync` only reads state it sets itself
  useEffect(() => { if (online) void sync(); }, [online]);

  const waiting = pending + conflicts;
  const label = !online ? t('offline') : waiting ? t('pending', { count: waiting }) : low ? t('lowBandwidth') : t('online');
  // app-shell 009: the topbar shows a pill only when something needs attention; the connection panel is otherwise
  // reached from the account menu.
  const attention = !online || waiting > 0 || low;
  const pillTone = !online || conflicts ? 'bg-status-critical-tint text-status-critical-text' : 'bg-surface-active text-fg-muted';
  return (
    <>
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-80 max-w-[calc(100vw-1rem)] p-3"
      trigger={
        attention ? (
          <button type="button" data-testid="offline-indicator" aria-label={label} className={`inline-flex h-[30px] items-center gap-[7px] rounded-full px-2.5 text-md font-semibold outline-none focus-visible:ring-2 focus-visible:ring-jade-glow ${pillTone}${conflicts ? '' : ' max-md:size-0 max-md:overflow-hidden max-md:p-0 max-md:opacity-0'}`}>
            <OfflineIcon size={14} aria-hidden />
            <span className="hidden whitespace-nowrap md:inline">{!online ? t('pillOffline') : label}</span>
          </button>
        ) : (
          <span data-testid="offline-indicator" aria-hidden className="size-0" />
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm font-semibold">{online ? t('onlineTitle') : t('offlineTitle')}</p>
        {!online && <p className="text-sm text-fg-muted">{t('offlineBody')}</p>}
        <Switch checked={low} onCheckedChange={setLowBandwidth} label={t('lowBandwidthLabel')} />
        <p className="text-xs text-fg-muted">{t('lowBandwidthHelp')}</p>
        {jobs.length > 0 && (
          <ul className="flex flex-col gap-2 border-t border-border pt-2">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-col gap-1 text-sm">
                <span className="font-medium">{j.label}</span>
                <span className="text-xs text-fg-muted">{j.status === 'pending' ? t('waiting') : j.status === 'conflict' ? t('conflict') : t('failed', { reason: j.error ?? '' })}</span>
                {j.status !== 'pending' && (
                  <span className="flex gap-2">
                    {j.status === 'conflict' && canReview(j) && <Button size="sm" onClick={() => { setOpen(false); setReviewing(j); }}>{t('review.open')}</Button>}
                    {j.status === 'conflict' && <Button size="sm" variant="secondary" onClick={() => void overwriteQueued(j.id).then(sync)}>{t('keepMine')}</Button>}
                    <Button size="sm" variant="secondary" onClick={() => void discardQueued(j.id)}>{t('discard')}</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {online && pending > 0 && <Button size="sm" loading={busy} onClick={() => void sync()}>{t('syncNow')}</Button>}
      </div>
    </Popover>
    <ConflictScreen job={reviewing} onClose={() => setReviewing(null)} onResolved={() => { refresh(); void sync(); }} />
    </>
  );
}
