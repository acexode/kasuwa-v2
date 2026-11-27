'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { cn, Textarea, Tooltip } from '@kasuwa/ui';
import { useCreateTask, useSaveNote, type RichDoc, type Target } from '@/features/activities/api';
import { LinkedTo } from '@/features/activities/linked-chips';
import { emailsToList } from '@/features/fields/codec';
import { useList } from '@/features/email/hooks';
import type { FieldMetadata, ItemResponse, RecordRow } from '@/lib/contracts';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { createStore } from '@/shell/registry/store';

export type ComposerMode = 'note' | 'whatsapp' | 'email' | 'sms' | 'call' | 'task';
export const COMPOSER_MODES: ComposerMode[] = ['note', 'whatsapp', 'email', 'sms', 'call', 'task'];

/** Header shortcuts (log, task, WhatsApp) ask the composer to switch mode and take focus. */
const request = createStore<{ mode: ComposerMode; n: number } | null>(null);
export const focusComposer = (mode: ComposerMode) => request.set((p) => ({ mode, n: (p?.n ?? 0) + 1 }));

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

export function Composer({ object, recordId, record, fields, recordLabel }: ComposerProps) {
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

  useEffect(() => {
    if (!req) return;
    if (!ch.reasons[req.mode]) setMode(req.mode);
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
    <div className="flex flex-col rounded-xl bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]" data-testid="composer">
      <div role="tablist" aria-label={t('composerMode')} className="flex gap-4 border-b border-divider px-3.5">
        {COMPOSER_MODES.map((m) => {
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
                'h-8 px-0.5 text-[13.5px]',
                mode === m ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong hover:text-ink',
                reason && 'cursor-not-allowed text-text-disabled hover:text-text-disabled',
              )}
            >
              {t(`modes.${m}`)}
            </button>
          );
          return reason ? <Tooltip key={m} content={t(`reasons.${reason}`)}>{tab}</Tooltip> : tab;
        })}
      </div>
      <form aria-label={t(`modes.${mode}`)} onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="flex min-h-[60px] flex-col gap-2 px-3.5 py-3">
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
        <div className="flex flex-wrap items-center gap-1.5 border-t border-divider px-3.5 py-2">
          <LinkedTo targets={links} locked={here} onChange={setLinks} />
          <span className="flex-1" />
          <button type="submit" disabled={!canSubmit} className="inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-[10px] bg-ink px-3 text-[13.5px] font-semibold text-fg-on-primary disabled:opacity-50">
            {submitLabel}
            <span className="font-mono text-[11px] font-medium opacity-70">⌘↵</span>
          </button>
        </div>
      </form>
    </div>
  );
}
