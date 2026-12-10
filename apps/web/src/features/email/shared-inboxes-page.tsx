'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, CopyIcon, EmailIcon, EmptyState, PlusIcon, Sheet, Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { SettingsPage } from '@/features/settings/chrome';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { btnSecondary32, ChannelMark } from '@/features/channels/ch-ui';
import { BodyRow, HeadRow, Initials, Surface, relPrimary } from '@/features/relay/relay-ui';
import { useSharedInboxes, useSharedInboxMessages, type SharedInbox } from './use-shared-inboxes';

const COLS = 'minmax(0,1.2fr) minmax(0,1.4fr) 96px 128px 96px';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function CreateSheet({ open, onOpenChange, onCreate }: { open: boolean; onOpenChange: (o: boolean) => void; onCreate: (i: { teamAddress: string; name?: string }) => Promise<{ inboundAddress: string }> }) {
  const t = useTranslations('w24b.sinbox');
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const made = await onCreate({ teamAddress: address.trim(), name: name.trim() || undefined });
      notify.success(t('created', { address: made.inboundAddress }));
      setAddress('');
      setName('');
      onOpenChange(false);
    } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('new')} subtitle={t('newHint')} closeLabel={t('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!EMAIL.test(address.trim()) || busy} onClick={() => void save()}>{t('create')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('teamAddress')} hint={t('teamAddressHint')}>{(id) => <YouInput id={id} type="email" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="sales@yourcompany.ng" />}</Labelled>
        <Labelled label={t('name')} hint={t('nameHint')}>{(id) => <YouInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <p className="m-0 rounded-[10px] bg-surface-sunken px-3 py-2.5 text-[13px] leading-normal text-slate-strong">{t('forwardNote')}</p>
      </div>
    </Sheet>
  );
}

function MessagesSheet({ inbox, onClose }: { inbox: SharedInbox | null; onClose: () => void }) {
  const t = useTranslations('w24b.sinbox');
  const f = useFormat();
  const q = useSharedInboxMessages(inbox?.channelId ?? null);
  const list = q.data ?? [];
  return (
    <Sheet open={!!inbox} onOpenChange={(o) => { if (!o) onClose(); }} title={inbox?.name ?? ''} subtitle={inbox?.teamAddress} closeLabel={t('close')} className="!max-w-[560px]">
      {q.isLoading ? <Skeleton className="m-6 h-40" /> : q.isError ? <div className="p-6"><Banner tone="danger" title={t('messagesFailed')}>{t('messagesFailedHint')}</Banner></div> : list.length === 0 ? (
        <div className="p-6"><EmptyState icon={<EmailIcon size={20} />} title={t('noMessages')} description={t('noMessagesHint', { address: inbox?.inboundAddress ?? '' })} /></div>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" aria-label={t('messages')}>
          {list.map((m) => {
            const who = m.participants.find((p) => p.role === 'from');
            return (
              <li key={m.id} className="flex gap-3 border-b border-divider px-6 py-3.5">
                <Initials name={who?.displayName ?? m.from ?? '?'} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex items-baseline gap-2">
                    <span className={`min-w-0 flex-1 truncate text-[14px] ${m.isRead ? 'font-medium' : 'font-semibold'}`}>{m.subject}</span>
                    <time dateTime={m.sentAt} className="flex-none text-[12px] tabular-nums text-slate">{f.relative(m.sentAt)}</time>
                  </div>
                  <span className="text-[12.5px] text-slate-strong">{who?.displayName ?? m.from}</span>
                  <span className="line-clamp-2 text-[13px] text-slate">{m.bodyText}</span>
                </div>
                {!m.isRead && <span aria-label={t('unread')} className="mt-2 size-[7px] flex-none rounded-full bg-jade" />}
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

/** Settings > Channels > Shared inboxes: team mailboxes (sales@, accounts@) that every member can read. */
export function SharedInboxesPage() {
  const t = useTranslations('w24b.sinbox');
  const f = useFormat();
  const api = useSharedInboxes();
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<SharedInbox | null>(null);
  const list = api.inboxes.data ?? [];
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); notify.success(t('copied')); } catch { notify.error(new Error(t('copyFailed'))); }
  };
  return (
    <SettingsPage
      wide
      title={t('title')}
      description={t('description')}
      actions={<button type="button" className={relPrimary} disabled={!api.canCreate} title={api.canCreate ? undefined : t('adminOnly')} onClick={() => setCreating(true)}><PlusIcon size={16} aria-hidden />{t('new')}</button>}
    >
      {!api.canCreate && <Banner tone="info" title={t('readOnly')}>{t('adminOnly')}</Banner>}
      {api.inboxes.isError ? <Banner tone="danger" title={t('loadFailed')}>{t('loadFailedHint')}</Banner> : api.inboxes.isLoading ? <Skeleton className="h-48 w-full" /> : (
        <Surface>
          {list.length === 0 ? (
            <div className="p-6"><EmptyState icon={<EmailIcon size={20} />} title={t('emptyTitle')} description={t('emptyHint')} action={api.canCreate ? <button type="button" className={relPrimary} onClick={() => setCreating(true)}>{t('new')}</button> : undefined} /></div>
          ) : (
            <div role="table" aria-label={t('title')} className="overflow-x-auto">
              <div className="min-w-[860px]">
                <HeadRow cols={COLS}><span>{t('col.inbox')}</span><span>{t('col.forward')}</span><span>{t('col.unread')}</span><span>{t('col.last')}</span><span /></HeadRow>
                {list.map((i) => (
                  <BodyRow key={i.channelId} cols={COLS} min={64}>
                    <span className="flex min-w-0 items-center gap-3">
                      <ChannelMark kind="EMAIL" size={28} />
                      <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{i.name}</span><span className="truncate text-[12.5px] text-slate">{i.teamAddress}</span></span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="truncate font-mono text-[12.5px] text-slate-strong">{i.inboundAddress ?? '-'}</span>
                      {i.inboundAddress && <button type="button" aria-label={t('copy', { name: i.name })} title={t('copy', { name: i.name })} onClick={() => void copy(i.inboundAddress!)} className="inline-flex size-7 flex-none items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><CopyIcon size={14} aria-hidden /></button>}
                    </span>
                    <span className="tabular-nums">{i.unread > 0 ? <span className="inline-flex h-6 items-center rounded-full bg-jade-tint px-2 text-[12px] font-semibold text-jade-text">{i.unread}</span> : <span className="text-slate">0</span>}</span>
                    <span className="text-[13px] tabular-nums text-slate-strong">{i.lastMessageAt ? f.relative(i.lastMessageAt) : t('never')}</span>
                    <button type="button" className={btnSecondary32} onClick={() => setOpen(i)}>{t('open')}</button>
                  </BodyRow>
                ))}
              </div>
            </div>
          )}
        </Surface>
      )}
      <CreateSheet open={creating} onOpenChange={setCreating} onCreate={api.create} />
      <MessagesSheet inbox={open} onClose={() => setOpen(null)} />
    </SettingsPage>
  );
}
