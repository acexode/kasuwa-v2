'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { AddTaskIcon, CallIcon, ClockIcon, ConversationsIcon, EmailIcon, KbdChip, LockIcon, NoteIcon, PaperPlaneIcon, SmsIcon, cn, Textarea, Tooltip } from '@kasuwa/ui';
import { useCreateTask, useSaveNote, type RichDoc, type Target } from '@/features/activities/api';
import { LinkedTo } from '@/features/activities/linked-chips';
import { emailsToList } from '@/features/fields/codec';
import { useList } from '@/features/email/hooks';
import type { FieldMetadata, ItemResponse, RecordRow } from '@/lib/contracts';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useMinWidth } from '@/shell/use-min-width';
import { rpBtn } from './rp-ui';
import { createStore } from '@/shell/registry/store';

export type ComposerMode = 'note' | 'whatsapp' | 'email' | 'sms' | 'call' | 'task';
export const COMPOSER_MODES: ComposerMode[] = ['note', 'whatsapp', 'email', 'sms', 'call', 'task'];
/** Tab order and drawings on the contact page: WhatsApp, SMS, Email, Note lead (the designed four), then the rest. */
const TAB_ORDER: ComposerMode[] = ['whatsapp', 'sms', 'email', 'note', 'call', 'task'];
const MODE_ICON = { whatsapp: ConversationsIcon, sms: SmsIcon, email: EmailIcon, note: NoteIcon, call: CallIcon, task: AddTaskIcon } as const;

/** Header shortcuts (log, task, WhatsApp) ask the composer to switch mode and take focus. */
const request = createStore<{ mode: ComposerMode; n: number; text?: string } | null>(null);
/** `text` pre-fills the box (a payment link, say) without sending anything. */
export const focusComposer = (mode: ComposerMode, text?: string) => request.set((p) => ({ mode, n: (p?.n ?? 0) + 1, text }));

type Conversation = { id: string; channel: string; status: string; lastInboundAt: string | null };
type Account = { id: string; handle: string };

/** Pure: the 24-hour free-reply window of a WhatsApp conversation, in minutes left (0 when closed). */
export function windowMinutesLeft(lastInboundAt: string | null, now = Date.now()): number {
  if (!lastInboundAt) return 0;
  return Math.max(0, Math.floor((new Date(lastInboundAt).getTime() + 24 * 3600_000 - now) / 60_000));
}

export const toDoc = (text: string): RichDoc => ({
  type: 'doc',
  content: text.split('\n').map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
});

const escHtml = (s: string) => s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!);
const toHtml = (text: string) => text.split('\n').map((l) => `<p>${escHtml(l)}</p>`).join('');

export type ComposerProps = {
  object: string;
  recordId: string;
  record: RecordRow;
  fields: FieldMetadata[];
  recordLabel: string;
  /** Side panel: keep the compact, borderless look. */
  flat?: boolean;
};

/** Everything the composer needs to know about what it can send from this record, and why not. */
function useChannels(object: string, recordId: string, fields: FieldMetadata[], record: RecordRow) {
  const accounts = useList<Account>('/connected-accounts');
  const isPerson = object === 'person';
  const thread = useQuery({
    queryKey: qk(getTenant(), 'inbox', 'person-thread', recordId),
    enabled: isPerson,
    staleTime: 30_000,
    queryFn: async () => (await api.get<ItemResponse<{ conversations: Conversation[] }>>(`/inbox/contacts/${recordId}/thread`)).data.conversations,
  });
  const emailField = fields.find((f) => f.type === 'EMAILS');
  const emails = emailField ? emailsToList(record[emailField.apiName]) : [];
  const convOf = (channel: string) => thread.data?.find((c) => c.channel === channel && c.status !== 'DONE') ?? thread.data?.find((c) => c.channel === channel) ?? null;
  const wa = convOf('WHATSAPP');
  const sms = convOf('SMS');
  const reasons: Partial<Record<ComposerMode, 'noPerson' | 'noConversation' | 'windowClosed' | 'noMailbox' | 'noCallLog'>> = {};
  if (!isPerson) { reasons.whatsapp = 'noPerson'; reasons.sms = 'noPerson'; }
  else {
    if (!wa) reasons.whatsapp = 'noConversation';
    else if (windowMinutesLeft(wa.lastInboundAt) === 0) reasons.whatsapp = 'windowClosed';
    if (!sms) reasons.sms = 'noConversation';
  }
  if (accounts.data && accounts.data.length === 0) reasons.email = 'noMailbox';
  reasons.call = 'noCallLog'; // no endpoint logs a manual call from a record page yet
  return { accounts: accounts.data ?? [], emails, wa, sms, reasons };
}

export function Composer({ object, recordId, record, fields, recordLabel, flat }: ComposerProps) {
  const t = useTranslations('recordPage.ws');
  const qc = useQueryClient();
  const here: Target = { object, id: recordId };
  const ch = useChannels(object, recordId, fields, record);
  const [mode, setMode] = useState<ComposerMode>('note');
  const [text, setText] = useState('');
  const [subject, setSubject] = useState('');
  const [due, setDue] = useState('');
  const [links, setLinks] = useState<Target[]>([here]);
  const box = useRef<HTMLTextAreaElement>(null);
  const req = request.use();
  const wide = useMinWidth(768);
  const desktop = wide && !flat;
  const d = (cls: string) => (flat ? '' : cls);

  useEffect(() => {
    if (!req) return;
    if (!ch.reasons[req.mode]) setMode(req.mode);
    if (req.text && !ch.reasons[req.mode]) setText(req.text);
    box.current?.focus();
    // `n` changes on every request even for the same mode.
  }, [req, ch.reasons]);
  useEffect(() => setLinks([{ object, id: recordId }]), [object, recordId]);

  const reset = () => { setText(''); setSubject(''); setDue(''); setLinks([here]); };
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk(getTenant(), 'timeline', object, recordId) });
    void qc.invalidateQueries({ queryKey: qk(getTenant(), 'activities') });
    void qc.invalidateQueries({ queryKey: qk(getTenant(), 'mail') });
  };

  const note = useSaveNote(here);
  const task = useCreateTask(here);
  const send = useMutation({
    mutationFn: async () => {
      if (mode === 'email') {
        const account = ch.accounts[0];
        if (!account) throw new Error(t('reasons.noMailbox'));
        return api.post('/messages/send', { accountId: account.id, to: ch.emails.slice(0, 1), subject, html: toHtml(text), links: links.map((l) => ({ object: l.object, recordId: l.id })) });
      }
      const conv = mode === 'whatsapp' ? ch.wa : ch.sms;
      if (!conv) throw new Error(t('reasons.noConversation'));
      return api.post(`/inbox/conversations/${conv.id}/reply`, { text });
    },
    onSuccess: () => { notify.success(t('sent')); reset(); refresh(); },
    onError: (e) => notify.error(e),
  });

  const body = text.trim();
  const busy = note.isPending || task.isPending || send.isPending;
  const canSubmit = !!body && !busy && (mode !== 'email' || (!!subject.trim() && ch.emails.length > 0));
  const submit = () => {
    if (!canSubmit) return;
    if (mode === 'note') note.mutate({ title: '', body: toDoc(text), targets: links }, { onSuccess: () => { notify.success(t('noteSaved')); reset(); }, onError: (e) => notify.error(e) });
    else if (mode === 'task') task.mutate({ title: body, dueAt: due ? new Date(due).toISOString() : null, targets: links }, { onSuccess: () => { notify.success(t('taskAdded')); reset(); }, onError: (e) => notify.error(e) });
    else send.mutate();
  };

  const left = mode === 'whatsapp' && ch.wa ? windowMinutesLeft(ch.wa.lastInboundAt) : 0;
  const placeholder = {
    note: t('placeholders.note'),
    whatsapp: t('placeholders.whatsapp', { name: recordLabel, left: `${Math.floor(left / 60)}h ${left % 60}m` }),
    email: t('placeholders.email', { name: recordLabel }),
    sms: t('placeholders.sms', { name: recordLabel }),
    call: '',
    task: t('placeholders.task'),
  }[mode];
  const submitLabel = { note: t('actions.note'), whatsapp: t('actions.send'), email: t('actions.send'), sms: t('actions.send'), call: '', task: t('actions.task') }[mode];

  return (
    <div className={cn('flex flex-col rounded-xl bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]', d('md:gap-3 md:rounded-card md:p-4 md:shadow-[var(--k-shadow-card)]'))} data-testid="composer">
      <div role="tablist" aria-label={t('composerMode')} className={cn('flex gap-4 border-b border-divider px-3.5', d('md:items-center md:px-0'))}>
        {(desktop ? TAB_ORDER : COMPOSER_MODES).map((m) => {
          const ModeIcon = MODE_ICON[m];
          const reason = ch.reasons[m];
          const tab = (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              aria-disabled={reason ? true : undefined}
              onClick={() => !reason && setMode(m)}
              className={cn(
                'h-8 px-0.5 text-[13.5px]', d('md:inline-flex md:h-10 md:items-center md:gap-1.5 md:px-1 md:text-[14px]'),
                mode === m ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong hover:text-ink',
                reason && 'cursor-not-allowed text-text-disabled hover:text-text-disabled',
              )}
            >
              {desktop && <ModeIcon size={16} strokeWidth={1.9} />}
              {t(`modes.${m}`)}
            </button>
          );
          return reason ? <Tooltip key={m} content={t(`reasons.${reason}`)}>{tab}</Tooltip> : tab;
        })}
        {desktop && ch.wa && (
          <span className={cn('ml-auto inline-flex h-6 items-center gap-1 rounded-full px-2 text-[12px] font-semibold tabular-nums', windowMinutesLeft(ch.wa.lastInboundAt) > 0 ? 'bg-jade-tint text-jade-text' : 'bg-seg-track text-slate-strong')} data-testid="wa-window">
            {windowMinutesLeft(ch.wa.lastInboundAt) > 0 ? <ClockIcon size={12} strokeWidth={2.2} /> : <LockIcon size={12} strokeWidth={2.2} />}
            {windowMinutesLeft(ch.wa.lastInboundAt) > 0 ? t('windowOpen', { time: `${Math.floor(windowMinutesLeft(ch.wa.lastInboundAt) / 60)}h ${String(windowMinutesLeft(ch.wa.lastInboundAt) % 60).padStart(2, '0')}m` }) : t('windowClosedChip')}
          </span>
        )}
      </div>
      <form aria-label={t(`modes.${mode}`)} onSubmit={(e) => { e.preventDefault(); submit(); }} className={d('md:flex md:flex-col md:gap-3')}>
        <div className={cn('flex min-h-[60px] flex-col gap-2 px-3.5 py-3', d('md:min-h-[72px] md:rounded-[10px] md:p-3 md:shadow-[inset_0_0_0_1px_var(--k-ring-control)]'))}>
          {mode === 'email' && (
            <>
              <p className="text-xs text-slate">{ch.emails[0] ? t('emailTo', { address: ch.emails[0] }) : t('reasons.noEmailAddress')}</p>
              <input aria-label={t('subject')} placeholder={t('subject')} value={subject} onChange={(e) => setSubject(e.target.value)} className="bg-transparent text-[14px] font-medium text-ink outline-none placeholder:text-slate" />
            </>
          )}
          <Textarea
            ref={box}
            aria-label={t(`modes.${mode}`)}
            rows={2}
            value={text}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }}
            className="min-h-0 resize-y rounded-none border-0 bg-transparent p-0 text-[14px] leading-[1.55] shadow-none outline-none ring-0 placeholder:text-slate focus-visible:ring-0"
          />
          {mode === 'task' && (
            <label className="flex items-center gap-2 text-xs text-slate">
              {t('due')}
              <input type="datetime-local" aria-label={t('due')} value={due} onChange={(e) => setDue(e.target.value)} className="rounded-md bg-transparent px-1 text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]" />
            </label>
          )}
        </div>
        <div className={cn('flex flex-wrap items-center gap-1.5 border-t border-divider px-3.5 py-2', d('md:gap-1 md:border-t-0 md:p-0'))}>
          <LinkedTo targets={links} locked={here} onChange={setLinks} />
          <span className="flex-1" />
          {desktop ? (
            <button type="submit" disabled={!canSubmit} className={rpBtn}>
              <PaperPlaneIcon size={16} strokeWidth={2} />
              {submitLabel}
              <KbdChip>⌘↵</KbdChip>
            </button>
          ) : (
            <button type="submit" disabled={!canSubmit} className="inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-[10px] bg-ink px-3 text-[13.5px] font-semibold text-fg-on-primary disabled:opacity-50">
              {submitLabel}
              <KbdChip tone="onPrimary">⌘↵</KbdChip>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
