'use client';

import { Wifi } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Badge, Button, IconButton, Popover, Switch, toast, OfflineIcon } from '@kasuwa/ui';
import { applyLowBandwidth, setLowBandwidth, useLowBandwidth } from './low-bandwidth';
import { discardQueued, overwriteQueued, syncNow, useOnline, useQueueStatus } from './offline-api';
import { registerServiceWorker } from './register-sw';

/**
 * Topbar status: connection state, writes waiting to sync, conflicts to resolve, and the low-bandwidth switch.
 * It also registers the service worker and replays the queue whenever the connection returns.
 */
export function OfflineIndicator() {
  const t = useTranslations('offline');
  const online = useOnline();
  const low = useLowBandwidth();
  const { pending, conflicts, jobs, refresh } = useQueueStatus();
  const [busy, setBusy] = useState(false);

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
  return (
    <Popover
      align="end"
      className="w-80 max-w-[calc(100vw-1rem)] p-3"
      trigger={
        <span className="relative inline-flex" data-testid="offline-indicator">
          <IconButton size="sm" variant="ghost" label={label} icon={online ? <Wifi size={16} /> : <OfflineIcon size={16} />} />
          {(!online || waiting > 0) && <Badge tone={conflicts ? 'danger' : 'accent'} className="pointer-events-none absolute -right-1 -top-1">{!online && !waiting ? '!' : waiting}</Badge>}
        </span>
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
                    {j.status === 'conflict' && <Button size="sm" onClick={() => void overwriteQueued(j.id).then(sync)}>{t('keepMine')}</Button>}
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
  );
}
