'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Card, IconButton, CloseIcon } from '@kasuwa/ui';
import { ScriptRunner } from '@/features/scripting/script-runner';
import { getAccessToken, getTenant } from '@/lib/api';
import { useFormat, usePreferences } from '@/lib/preferences';
import { openSidePanel } from '@/shell/registry/side-panels';
import type { ScreenPop } from './types';

/** Subscribes to the agent's telephony SSE stream (EventSource cannot send headers, so the token rides in the query). */
export function useScreenPops(): [ScreenPop | null, () => void] {
  const [pop, setPop] = useState<ScreenPop | null>(null);
  useEffect(() => {
    const token = getAccessToken();
    const tenant = getTenant();
    if (!token || !tenant || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/v1/telephony/stream?access_token=${encodeURIComponent(token)}&tenant=${encodeURIComponent(tenant)}`);
    const onPop = (ev: MessageEvent) => {
      try { setPop(JSON.parse(ev.data as string) as ScreenPop); } catch { /* ignore a malformed frame */ }
    };
    es.addEventListener('screen-pop', onPop);
    return () => { es.removeEventListener('screen-pop', onPop); es.close(); };
  }, []);
  return [pop, () => setPop(null)];
}

export function ScreenPopCard({ pop, onClose }: { pop: ScreenPop; onClose: () => void }) {
  const t = useTranslations('telephony.pop');
  const f = useFormat();
  const script = pop.extras.script;
  return (
    <Card role="dialog" aria-label={t('title')} className="fixed right-4 bottom-4 z-dialog flex max-h-[80vh] w-96 flex-col gap-3 overflow-y-auto shadow-lg">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-fg-muted">{pop.direction === 'INBOUND' ? t('inbound') : t('outbound')} · {pop.number ?? t('unknownNumber')}</div>
          <h2 className="truncate text-md font-semibold">{pop.contact?.name || t('unknownCaller')}</h2>
          {pop.contact?.namePronunciation && <div className="text-sm text-fg-muted">{t('sayName', { guide: pop.contact.namePronunciation })}</div>}
          {pop.contact && <div className="text-sm text-fg-muted">{[pop.contact.jobTitle, pop.contact.companyName].filter(Boolean).join(' · ')}</div>}
        </div>
        <IconButton label={t('dismiss')} icon={<CloseIcon size={16} />} onClick={onClose} />
      </div>
      {pop.recentInteractions.length > 0 && (
        <section><h3 className="mb-1 text-sm font-medium">{t('recent')}</h3>
          <ul className="text-sm">{pop.recentInteractions.map((r, i) => <li key={i} className="flex justify-between gap-2"><span>{r.name}</span><span className="text-fg-muted">{f.relative(r.happenedAt)}</span></li>)}</ul>
        </section>
      )}
      {pop.openTickets.length > 0 && (
        <section><h3 className="mb-1 text-sm font-medium">{t('tickets')}</h3>
          <ul className="text-sm">{pop.openTickets.map((k) => <li key={k.id}>{k.subject} <span className="text-fg-muted">({k.status})</span></li>)}</ul>
        </section>
      )}
      {script && <section><h3 className="mb-1 text-sm font-medium">{script.name}</h3><ScriptRunner callId={pop.callId} versionId={script.versionId} /></section>}
    </Card>
  );
}

export function ScreenPopHost() {
  const [pop, close] = useScreenPops();
  // The inbox shows the call in its own call-mode layout.
  const onInbox = /\/inbox(\/|$)/.test(usePathname() ?? '');
  // App preferences > "Open the caller's record when a call comes in".
  const { openCallerRecord } = usePreferences();
  const callId = pop?.callId;
  const callerId = pop?.contact?.id;
  useEffect(() => {
    if (openCallerRecord && callId && callerId && pop?.direction === 'INBOUND') openSidePanel('record.preview', { object: 'person', id: callerId });
    // One open per call.
  }, [callId]);
  return pop && !onInbox ? <ScreenPopCard pop={pop} onClose={close} /> : null;
}
