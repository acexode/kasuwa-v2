'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton, Tooltip } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { btnPrimary32, StatusDot } from '@/features/channels/ch-ui';
import { relChip } from '@/features/relay/relay-ui';
import { Eyebrow, initials } from './parts';
import { useConversationContact, usePersonSearch, useRouting } from './use-inbox-tools';

const field = 'h-8 min-w-0 flex-1 rounded-[8px] bg-surface px-2.5 text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:text-slate focus-visible:ring-2 focus-visible:ring-focus';

/** Context-panel block for a conversation with no contact: create one from the address, or link an existing one. */
export function ContactLink({ conversationId, address }: { conversationId: string; address: string | null }) {
  const t = useTranslations('w24b.inb');
  const api = useConversationContact(conversationId);
  const [mode, setMode] = useState<'create' | 'link' | null>(null);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const hits = usePersonSearch(find);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); notify.success(done); setMode(null); } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  return (
    <section className="flex flex-col gap-2 border-b border-divider px-4 py-3" aria-label={t('title')}>
      <Eyebrow>{t('title')}</Eyebrow>
      <p className="m-0 text-[13px] leading-normal text-slate-strong">{t('hint', { address: address ?? '' })}</p>
      {mode === null && (
        <div className="flex gap-2">
          <button type="button" className={relChip} onClick={() => setMode('create')}>{t('create')}</button>
          <button type="button" className={relChip} onClick={() => setMode('link')}>{t('link')}</button>
        </div>
      )}
      {mode === 'create' && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (first.trim()) void run(() => api.create({ firstName: first.trim(), lastName: last.trim() }), t('created')); }}>
          <div className="flex gap-2">
            <input autoFocus aria-label={t('firstName')} placeholder={t('firstName')} value={first} onChange={(e) => setFirst(e.target.value)} className={field} />
            <input aria-label={t('lastName')} placeholder={t('lastName')} value={last} onChange={(e) => setLast(e.target.value)} className={field} />
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={!first.trim() || busy} className={btnPrimary32}>{t('createAction')}</button>
            <button type="button" className={relChip} onClick={() => setMode(null)}>{t('cancel')}</button>
          </div>
        </form>
      )}
      {mode === 'link' && (
        <div className="flex flex-col gap-2">
          <input autoFocus aria-label={t('search')} placeholder={t('search')} value={find} onChange={(e) => setFind(e.target.value)} className={field.replace('flex-1', 'w-full')} />
          {find.trim().length >= 2 && (
            hits.isLoading ? <Skeleton className="h-10" /> : (hits.data?.length ?? 0) === 0 ? <p className="m-0 text-[13px] text-slate">{t('noMatch')}</p> : (
              <ul className="m-0 flex list-none flex-col p-0" aria-label={t('results')}>
                {hits.data!.map((p) => (
                  <li key={p.id}>
                    <button type="button" disabled={busy} onClick={() => void run(() => api.link(p.id), t('linked', { name: p.name }))} className="flex w-full items-center gap-2.5 rounded-[8px] px-1.5 py-1.5 text-left outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50">
                      <span className="inline-flex size-7 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[11px] font-bold text-slate-strong">{initials(p.name)}</span>
                      <span className="flex min-w-0 flex-col"><span className="truncate text-[13.5px] font-medium">{p.name}</span><span className="truncate text-[12px] text-slate">{[p.company, p.email ?? p.phone].filter(Boolean).join(' · ')}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          )}
          <div><button type="button" className={relChip} onClick={() => setMode(null)}>{t('cancel')}</button></div>
        </div>
      )}
    </section>
  );
}

/** Strip under the programme line: the agent's own routing status and "Pull next" for pull queues. */
export function PullNextBar({ onPulled }: { onPulled: (conversationId: string) => void }) {
  const t = useTranslations('w24b.inb');
  const api = useRouting();
  const [busy, setBusy] = useState(false);
  const me = api.me.data;
  if (api.me.isLoading) return <Skeleton className="m-3 h-8" />;
  if (api.me.isError || !me) return <div className="border-b border-divider px-4 py-2 text-[12.5px] text-slate">{t('statusFailed')}</div>;
  // Load is what the API says the agent holds now, against the per-channel limits that apply to those channels.
  const openCount = me.openConversations;
  const limit = Object.values(me.capacity).reduce((a, b) => a + b, 0);
  const online = me.presence === 'ONLINE';
  const pull = async () => {
    setBusy(true);
    try {
      const c = await api.pull();
      if (c) { notify.success(t('pulled', { name: c.subject })); onPulled(c.id); } else notify.info(t('nothing'));
    } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  const button = (
    <button type="button" disabled={!online || busy} onClick={() => void pull()} className={btnPrimary32}>{t('pull')}</button>
  );
  return (
    <div className="flex min-h-11 items-center gap-2 border-b border-divider py-1.5 pl-4 pr-3.5 text-[12.5px]" aria-label={t('status')}>
      <StatusDot tone={me.presence === 'ONLINE' ? 'ok' : me.presence === 'AWAY' ? 'attention' : 'off'}>{t(`presence.${me.presence}`)}</StatusDot>
      <span className="min-w-0 flex-1 truncate tabular-nums text-slate">{limit > 0 ? t('load', { open: openCount, limit }) : t('openOnly', { open: openCount })}</span>
      {online ? button : <Tooltip content={t('goOnline')}><span>{button}</span></Tooltip>}
    </div>
  );
}
