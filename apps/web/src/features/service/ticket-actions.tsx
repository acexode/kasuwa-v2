'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AssignIcon, Checkbox, Dialog, DropdownMenu, MoreIcon, SparklesIcon, SplitIcon, SurveysIcon } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { btnSecondary32 } from '@/features/channels/ch-ui';
import { ghostIconBtn } from '@/features/relay/detail-ui';
import { relBtn, relPrimary } from '@/features/relay/relay-ui';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { useFormat } from '@/lib/preferences';
import { useTicketActions } from './use-ticket-actions';

export type SplittableMessage = { id: string; kind: 'public' | 'internal' | 'system'; authorName: string | null; bodyText: string; createdAt: string };

/** "Assign" in the ticket header: auto-assign from the queue, hand it to a queue, or to a person. */
export function AssignMenu({ ticketId, disabled }: { ticketId: string; disabled?: boolean }) {
  const t = useTranslations('w24b.tkt');
  const api = useTicketActions(ticketId);
  const run = async (input: Parameters<typeof api.assign>[0], done: string) => {
    try { await api.assign(input); notify.success(done); } catch (e) { notify.error(e); }
  };
  const targets = api.targets.data;
  return (
    <DropdownMenu
      trigger={<button type="button" disabled={disabled} className={relBtn}><AssignIcon size={16} strokeWidth={2} aria-hidden />{t('assign')}</button>}
      items={[
        { label: t('auto'), icon: <SparklesIcon size={16} aria-hidden />, onSelect: () => void run({ auto: true }, t('assigned')) },
        { type: 'separator' },
        { type: 'label', label: t('queues') },
        ...(targets?.queues ?? []).map((q) => ({ label: q.name, onSelect: () => void run({ queueId: q.id }, t('movedTo', { name: q.name })) })),
        { type: 'separator' },
        { type: 'label', label: t('people') },
        ...(targets?.members ?? []).map((m) => ({ label: `${m.name} · ${t('open', { count: m.openTickets })}`, onSelect: () => void run({ memberId: m.memberId }, t('assignedTo', { name: m.name })) })),
        ...(!targets ? [{ label: t('loading'), disabled: true }] : []),
      ]}
    />
  );
}

/** Pick the messages that belong to a different problem and move them into a new ticket. */
export function SplitDialog({ ticketId, messages, open, onOpenChange, onSplit }: { ticketId: string; messages: SplittableMessage[]; open: boolean; onOpenChange: (o: boolean) => void; onSplit?: (id: string) => void }) {
  const t = useTranslations('w24b.tkt');
  const f = useFormat();
  const api = useTicketActions(ticketId);
  const [picked, setPicked] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [busy, setBusy] = useState(false);
  const list = messages.filter((m) => m.kind !== 'system');
  const all = picked.length === list.length;
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.split({ messageIds: picked, subject: subject.trim() || undefined });
      notify.success(t('splitDone', { number: r.number }));
      setPicked([]); setSubject('');
      onOpenChange(false);
      onSplit?.(r.id);
    } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('splitTitle')}
      description={t('splitHint')}
      closeLabel={t('close')}
      size="lg"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!picked.length || busy || all} onClick={() => void go()}>{t('splitAction', { count: picked.length })}</button></>}
    >
      <div className="flex flex-col gap-4">
        {list.length === 0 ? <p className="m-0 text-md text-slate-strong">{t('splitEmpty')}</p> : (
          <ul className="m-0 flex max-h-[320px] list-none flex-col overflow-auto rounded-[10px] p-0 shadow-[inset_0_0_0_1px_var(--k-ring)]" aria-label={t('splitMessages')}>
            {list.map((m) => (
              <li key={m.id} className="border-b border-divider px-3 py-2.5 last:border-b-0">
                <Checkbox
                  checked={picked.includes(m.id)}
                  onCheckedChange={(v) => setPicked(v === true ? [...picked, m.id] : picked.filter((x) => x !== m.id))}
                  label={
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[12.5px] text-slate">{m.authorName ?? t('unknownAuthor')} · {m.kind === 'internal' ? t('note') : t('reply')} · {f.dateTime(m.createdAt)}</span>
                      <span className="line-clamp-2 whitespace-pre-wrap text-[14px] leading-snug">{m.bodyText}</span>
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {all && list.length > 0 && <p role="status" className="m-0 text-[12.5px] text-champagne-text">{t('splitAll')}</p>}
        <Labelled label={t('splitSubject')} hint={t('splitSubjectHint')}>{(id) => <YouInput id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Labelled>
      </div>
    </Dialog>
  );
}

/** "..." in the ticket header: split the ticket, send a survey. */
export function TicketMoreMenu({ ticketId, messages, disabled, onSplit }: { ticketId: string; messages: SplittableMessage[]; disabled?: boolean; onSplit?: (id: string) => void }) {
  const t = useTranslations('w24b.tkt');
  const api = useTicketActions(ticketId);
  const [splitOpen, setSplitOpen] = useState(false);
  const surveys = api.surveys.data ?? [];
  const send = async (id: string, name: string) => {
    try { await api.sendSurvey(id); notify.success(t('surveySent', { name })); } catch (e) { notify.error(e); }
  };
  return (
    <>
      <DropdownMenu
        align="end"
        trigger={<button type="button" disabled={disabled} aria-label={t('more')} title={t('more')} className={ghostIconBtn}><MoreIcon size={16} aria-hidden /></button>}
        items={[
          { label: t('split'), icon: <SplitIcon size={16} aria-hidden />, onSelect: () => setSplitOpen(true) },
          surveys.length
            ? { label: t('survey'), icon: <SurveysIcon size={16} aria-hidden />, children: surveys.map((s) => ({ label: s.name, onSelect: () => void send(s.id, s.name) })) }
            : { label: t('noSurveys'), icon: <SurveysIcon size={16} aria-hidden />, disabled: true },
        ]}
      />
      <SplitDialog ticketId={ticketId} messages={messages} open={splitOpen} onOpenChange={setSplitOpen} onSplit={onSplit} />
    </>
  );
}
