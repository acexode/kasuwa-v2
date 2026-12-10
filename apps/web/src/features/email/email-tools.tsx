'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ClockIcon, Dialog, DropdownMenu, EmptyState, FileTextIcon, LinkIcon, NoteIcon, Sheet, Skeleton, Switch, TrashIcon, ViewedIcon, Tooltip } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { rpIconBtn } from '@/features/record-page/rp-ui';
import { btnSecondary32 } from '@/features/channels/ch-ui';
import { relPrimary } from '@/features/relay/relay-ui';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { htmlToText } from './html-text';
import { useEmailDrafts, type EmailDraft } from './use-email-drafts';
import { useEmailSnippets } from './use-email-snippets';
import { useMessageTracking } from './use-message-tracking';

const preview = (html: string, n = 48) => { const t = htmlToText(html).replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n)}…` : t; };

/** Composer button: insert a saved snippet (`/thanks`), or save a new one. */
export function SnippetPicker({ onPick }: { onPick: (text: string) => void }) {
  const t = useTranslations('w24b.mail');
  const api = useEmailSnippets();
  const [creating, setCreating] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const [body, setBody] = useState('');
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = api.snippets.data ?? [];
  const save = async () => {
    setBusy(true);
    try {
      await api.create({ shortcut: shortcut.trim().replace(/^\//, ''), bodyHtml: `<p>${body.trim().replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)}</p>`, shared });
      notify.success(t('snippetSaved'));
      setShortcut(''); setBody(''); setShared(false); setCreating(false);
    } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  return (
    <>
      <DropdownMenu
        align="start"
        trigger={<button type="button" aria-label={t('snippets')} title={t('snippets')} className={rpIconBtn}><FileTextIcon size={16} strokeWidth={1.9} aria-hidden /></button>}
        items={[
          { type: 'label', label: t('snippets') },
          ...(list.length ? list.slice(0, 12).map((s) => ({ label: `/${s.shortcut} · ${preview(s.body_html, 36)}`, onSelect: () => onPick(htmlToText(s.body_html)) })) : [{ label: t('noSnippets'), disabled: true }]),
          { type: 'separator' },
          { label: t('newSnippet'), onSelect: () => setCreating(true) },
        ]}
      />
      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title={t('newSnippet')}
        description={t('newSnippetHint')}
        closeLabel={t('close')}
        footer={<><button type="button" className={btnSecondary32} onClick={() => setCreating(false)}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!shortcut.trim() || !body.trim() || busy} onClick={() => void save()}>{t('saveSnippet')}</button></>}
      >
        <div className="flex flex-col gap-4">
          <Labelled label={t('shortcut')} hint={t('shortcutHint')}>{(id) => <YouInput id={id} value={shortcut} onChange={(e) => setShortcut(e.target.value)} placeholder="thanks" className="font-mono" />}</Labelled>
          <Labelled label={t('snippetBody')}>{(id) => <textarea id={id} rows={4} value={body} onChange={(e) => setBody(e.target.value)} className="w-full resize-y rounded-nav bg-surface px-3 py-2.5 text-[14px] leading-[1.55] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />}</Labelled>
          <div className="flex items-center gap-3"><Switch checked={shared} onCheckedChange={setShared} aria-label={t('shareSnippet')} /><span className="text-[14px]">{t('shareSnippet')}</span></div>
        </div>
      </Dialog>
    </>
  );
}

/** Composer button with the drafts count; opens the list of saved drafts and scheduled mails. */
export function DraftsButton({ onResume }: { onResume: (d: EmailDraft) => void }) {
  const t = useTranslations('w24b.mail');
  const f = useFormat();
  const confirm = useConfirm();
  const api = useEmailDrafts();
  const [open, setOpen] = useState(false);
  const list = api.drafts.data ?? [];
  const drop = async (d: EmailDraft) => {
    if (!(await confirm({ title: t('deleteDraftConfirm'), danger: true, confirmLabel: t('delete') }))) return;
    try { await api.remove(d.id); } catch (e) { notify.error(e); }
  };
  return (
    <>
      <Tooltip content={t('drafts')}>
        <button type="button" aria-label={t('drafts')} onClick={() => setOpen(true)} className={rpIconBtn}>
          <ClockIcon size={16} strokeWidth={1.9} aria-hidden />
          {list.length > 0 && <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-jade px-1 text-[10px] font-semibold text-fg-on-primary tabular-nums">{list.length}</span>}
        </button>
      </Tooltip>
      <Sheet open={open} onOpenChange={setOpen} title={t('drafts')} subtitle={t('draftsHint')} closeLabel={t('close')} className="!max-w-[520px]">
        {api.drafts.isLoading ? <Skeleton className="m-6 h-32" /> : list.length === 0 ? (
          <div className="p-6"><EmptyState icon={<NoteIcon size={20} />} title={t('noDrafts')} description={t('noDraftsHint')} /></div>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0" aria-label={t('drafts')}>
            {list.map((d) => (
              <li key={d.id} className="flex flex-col gap-1.5 border-b border-divider px-6 py-4">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{d.payload.subject || t('noSubject')}</span>
                  {d.status === 'scheduled' && d.scheduled_at
                    ? <span className="inline-flex h-6 items-center rounded-full bg-champagne-tint px-2 text-[12px] font-semibold text-champagne-text">{t('scheduledFor', { when: f.dateTime(d.scheduled_at) })}</span>
                    : <span className="inline-flex h-6 items-center rounded-full bg-divider px-2 text-[12px] font-semibold text-slate-strong">{t('draft')}</span>}
                </div>
                <span className="truncate text-[12.5px] text-slate-strong">{d.payload.to?.length ? t('toLine', { to: d.payload.to.join(', ') }) : t('noRecipient')}</span>
                <span className="line-clamp-2 text-[13px] text-slate">{preview(d.payload.html ?? '', 140)}</span>
                <div className="flex gap-2 pt-1">
                  <button type="button" className={btnSecondary32} onClick={() => { onResume(d); setOpen(false); }}>{d.status === 'scheduled' ? t('edit') : t('resume')}</button>
                  <button type="button" aria-label={t('deleteDraft')} title={t('deleteDraft')} className="inline-flex size-8 items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus" onClick={() => void drop(d)}><TrashIcon size={16} aria-hidden /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </>
  );
}

/** Opens and clicks of a sent email, from the tracking pixel and links. Mail scanners are counted apart. */
export function MessageTracking({ messageId }: { messageId: string }) {
  const t = useTranslations('w24b.mail');
  const q = useMessageTracking(messageId);
  // A span, not the Skeleton div: the chip sits inside a <p> in the email list.
  if (q.isLoading) return <span aria-hidden className="k-skeleton inline-block h-5 w-32 rounded-chip bg-[linear-gradient(90deg,var(--k-skeleton-from)_25%,var(--k-skeleton-to)_50%,var(--k-skeleton-from)_75%)] bg-[length:200%_100%]" />;
  if (q.isError || !q.data) return <span className="text-[12px] text-slate">{t('trackingFailed')}</span>;
  const { opens, clicks, botEvents } = q.data;
  const quiet = 'inline-flex h-[22px] items-center gap-1 rounded-tag bg-divider px-2 text-[12px] font-medium text-slate-strong tabular-nums';
  const seen = 'inline-flex h-[22px] items-center gap-1 rounded-tag bg-jade-tint px-2 text-[12px] font-semibold text-jade-text tabular-nums';
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" aria-label={t('tracking')}>
      <span className={opens ? seen : quiet}><ViewedIcon size={12} aria-hidden />{t('opens', { count: opens })}</span>
      <span className={clicks ? seen : quiet}><LinkIcon size={12} aria-hidden />{t('clicks', { count: clicks })}</span>
      {botEvents > 0 && <Tooltip content={t('botHint')}><span className="text-[12px] text-slate">{t('bots', { count: botEvents })}</span></Tooltip>}
    </span>
  );
}
