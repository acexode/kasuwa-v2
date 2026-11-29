'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  CheckIcon, ConversationsIcon, EmailIcon, KnowledgeBaseIcon, PauseIcon, ReplyIcon, Breadcrumb, DropdownMenu, Skeleton, SmsIcon, UssdIcon, WebchatIcon, CallIcon, LinkIcon, cn,
  type IconComponent,
} from '@kasuwa/ui';
import { api } from '@/lib/api';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useTimeline } from '@/features/activities/api';
import { useTitle, useTitles } from '@/features/fields';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { countdown, TICKET_PRIORITIES, useServiceAction, useServiceQuery, type Ticket } from './hooks';
import { Disc, Eyebrow, PriorityBars, ViewTabs, priorityLevel } from './ui';

type Message = { id: string; kind: 'public' | 'internal' | 'system'; direction: string; authorName: string | null; bodyText: string; delivery: string; createdAt: string };
type Sla = { id: string; kind: string; status: string; dueAt: string; targetMinutes: number; pausedAt?: string | null };
type Macro = { id: string; name: string };
type Hit = { articleId: string; title: string; summary: string | null };

const STAGES = ['new', 'open', 'pending', 'solved', 'closed'] as const;
const CH: Record<string, IconComponent> = { whatsapp: ConversationsIcon, sms: SmsIcon, email: EmailIcon, web: WebchatIcon, webchat: WebchatIcon, ussd: UssdIcon, voice: CallIcon, phone: CallIcon };
const CHANNEL_NAME: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', web: 'Web', webchat: 'Web chat', ussd: 'USSD', voice: 'Voice', phone: 'Phone' };
const chName = (c: string) => CHANNEL_NAME[c?.toLowerCase()] ?? c;
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const kbd = 'rounded-[4px] border border-ring-control px-1 font-mono text-[11px] text-slate';

function SlaBand({ id, ticket }: { id: string; ticket: Ticket }) {
  const t = useTranslations('service.workspace');
  const q = useServiceQuery<Sla[]>(`/tickets/${id}/sla`);
  if (!q.data?.length) return null;
  const start = new Date(ticket.createdAt).getTime();
  const now = Date.now();
  const cell = (kind: string) => {
    const s = q.data!.find((x) => x.kind === kind);
    if (!s) return null;
    const due = new Date(s.dueAt).getTime();
    const pct = Math.min(100, Math.max(0, ((now - start) / Math.max(1, due - start)) * 100));
    const c = s.status === 'running' ? countdown(s.dueAt, now) : null;
    const target = s.targetMinutes >= 60 ? `${Math.round(s.targetMinutes / 60)}h` : `${s.targetMinutes}m`;
    const tone = s.status === 'breached' || c?.overdue ? 'bg-status-critical' : s.status === 'met' ? 'bg-text-disabled' : s.status === 'paused' ? 'bg-slate-strong' : pct >= 75 ? 'bg-champagne' : 'bg-jade';
    const left = s.status === 'running' || s.status === 'paused' ? countdown(s.dueAt, now) : null;
    return (
      <div key={kind} className="flex min-w-0 flex-col gap-2">
        <div className="flex items-baseline gap-2">
          <Eyebrow>{t(`sla.${kind}`)}</Eyebrow>
          <span className="text-[12.5px] text-slate">{t('target', { target })}</span>
          <span className="ml-auto inline-flex items-center gap-2 text-[13px]">
            {s.status === 'paused' && <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full bg-divider px-2 font-semibold text-slate-strong"><PauseIcon size={12} aria-hidden />{t('pausedFor', { why: t(ticket.status === 'on_hold' ? 'onHold' : 'awaitingCustomer') })}</span>}
            {s.status === 'met' && <span className="inline-flex items-center gap-[5px] font-mono font-medium text-slate-strong"><CheckIcon size={12} aria-hidden />{t('slaState.met')}</span>}
            {s.status === 'breached' && <span className="font-mono font-semibold text-status-critical-text">{t('slaState.breached')}</span>}
            {left && <span className={cn('font-mono font-semibold tabular-nums', left.overdue && 'text-status-critical-text')}>{left.overdue ? t('overdue', { time: left.label }) : t('left', { time: left.label })}</span>}
          </span>
        </div>
        <span className="relative block h-1 rounded-[2px] bg-divider">
          <span style={{ width: `${pct}%` }} className={cn('absolute inset-y-0 left-0 rounded-[2px]', tone)} />
          <span aria-hidden title={t('warnAt')} className="absolute -top-[3px] left-[75%] h-2.5 w-px bg-text-disabled" />
        </span>
      </div>
    );
  };
  return (
    <div aria-label={t('slaTitle')} className="mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-8 rounded-[12px] px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--k-ring)]">
      {cell('first_response')}
      {cell('resolution')}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex flex-col gap-0.5 py-1.5"><span className="text-[12px] text-slate">{label}</span><span className="min-h-5 text-[14px] leading-[1.45]">{children}</span></div>;
}

export function TicketWorkspace({ id }: { id: string }) {
  const t = useTranslations('service');
  const { tenant } = useParams<{ tenant: string }>();
  const ticket = useServiceQuery<Ticket>(`/records/ticket/${id}`);
  const thread = useServiceQuery<Message[]>(`/tickets/${id}/thread`);
  const macros = useServiceQuery<Macro[]>('/macros?active=true');
  const suggestions = useServiceQuery<Hit[]>(`/tickets/${id}/suggested-articles`);
  const linked = useServiceQuery<string[]>(`/tickets/${id}/articles`, 'linked');
  const toggleLink = useServiceAction((v: { articleId: string; on: boolean }) => (v.on ? api.delete(`/tickets/${id}/articles/${v.articleId}`) : api.post(`/tickets/${id}/articles`, { articleId: v.articleId })));
  const children = useServiceQuery<Ticket[]>(`/tickets/${id}/children`);
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<'public' | 'internal'>('public');
  const [tab, setTab] = useState('conversation');
  const [mergeOpen, setMergeOpen] = useState(false);
  const [addingChild, setAddingChild] = useState(false);
  const [childSubject, setChildSubject] = useState('');
  const f = useFormat();
  const timeline = useTimeline({ object: 'ticket', id });
  const [mergeInto, setMergeInto] = useState('');
  const tk = ticket.data;
  const contact = useTitle(tk?.contactId ? { kind: 'record', object: 'person' } : null, tk?.contactId);
  const queueNames = useTitles(tk?.queueId ? { kind: 'record', object: 'ticketQueue' } : null, tk?.queueId ? [tk.queueId] : []);
  const assignee = useTitle(tk?.assigneeId ? { kind: 'member' } : null, tk?.assigneeId);

  const reply = useServiceAction(() => api.post(`/tickets/${id}/reply`, { body, kind }), { onDone: () => setBody('') });
  const patch = useServiceAction((p: Record<string, unknown>) => api.patch(`/records/ticket/${id}`, p));
  const macro = useServiceAction((macroId: string) => api.post(`/tickets/${id}/macros/${macroId}`), { success: t('workspace.macroApplied'), onDone: () => setBody('') });
  const merge = useServiceAction(() => api.post(`/tickets/${id}/merge`, { intoTicketId: mergeInto }), { success: t('workspace.merged'), onDone: () => { setMergeInto(''); setMergeOpen(false); } });
  const addChild = useServiceAction(() => api.post(`/tickets/${id}/children`, { subject: childSubject }), { onDone: () => { setChildSubject(''); setAddingChild(false); } });
  const past = useServiceQuery<Ticket[]>(tk?.contactId ? `/records/ticket?filter=${encodeURIComponent(JSON.stringify({ contactId: { eq: tk.contactId } }))}&limit=100` : null, 'past');
  const survey = useServiceQuery<{ score: number | null; kind?: string; respondedAt?: string | null } | null>(`/tickets/${id}/survey`);
  const slash = /^\/(\S*)$/.exec(body);
  const macroHits = useMemo(() => (slash ? (macros.data ?? []).filter((m) => m.name.toLowerCase().includes(slash[1]!.toLowerCase())).slice(0, 6) : []), [slash, macros.data]);

  if (ticket.isLoading) return <div className="p-6"><Skeleton className="h-64" /></div>;
  if (!tk) return <p className="p-6">{t('workspace.notFound')}</p>;
  const closed = tk.status === 'closed';
  const stage = STAGES.indexOf(tk.status as (typeof STAGES)[number]);
  const Ch = CH[tk.channel?.toLowerCase()] ?? WebchatIcon;
  const contactName = contact.data?.label;
  const msgs = thread.data ?? [];
  const meta = [t(`priority.${tk.priority}`)];

  return (
    <main className="flex flex-col text-ink">
      <BreadcrumbSlot><Breadcrumb navLabel={t('title')} items={[{ label: t('service') }, { label: t('title'), href: `/${tenant}/service` }, { label: `TK-${tk.number}` }]} /></BreadcrumbSlot>
      <div className="px-7 pt-4">
        <div className="flex h-[26px] items-center justify-between"><Eyebrow className="text-[12px] font-medium tracking-[0.06em]">{t('workspace.eyebrow', { code: `TK-${tk.number}` })}</Eyebrow></div>
        <div className="mt-1.5 flex flex-wrap items-center gap-4">
          <span className="flex size-12 flex-none items-center justify-center rounded-[12px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><SmsIcon size={20} aria-hidden /></span>
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5">
            <h1 className="m-0 rounded-[6px] text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em]">{tk.subject}</h1>
            <p className="m-0 text-[14px] leading-[1.5] text-slate-strong">
              {contactName && <><span className="inline-flex h-6 items-center gap-1.5 pl-0.5 pr-2 text-[13px] font-medium text-ink"><Disc name={contactName} />{contactName}</span><span aria-hidden className="text-text-disabled"> · </span></>}
              {tk.queueId && queueNames.get(tk.queueId) && <>{t('workspace.queueName', { name: queueNames.get(tk.queueId)! })}<span aria-hidden className="text-text-disabled"> · </span></>}
              <span className="inline-flex items-center gap-2 align-middle"><PriorityBars level={priorityLevel(tk.priority)} label={t('priorityLabel', { priority: meta[0]! })} /><span className="text-[13px]">{meta[0]}</span></span>
              {assignee.data && <><span aria-hidden className="text-text-disabled"> · </span>{t('workspace.assignedTo', { name: assignee.data.label })}</>}
              <span aria-hidden className="text-text-disabled"> · </span>{chName(tk.channel)}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={closed} onClick={() => { setTab('conversation'); setKind('public'); document.getElementById('ticket-composer')?.focus(); }} className="inline-flex h-9 items-center gap-2.5 whitespace-nowrap rounded-[10px] bg-jade px-3.5 text-[14px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:opacity-60">{t('workspace.reply')}<span className="font-mono text-[11px] font-medium opacity-70">R</span></button>
            <AskAiButton record={{ object: 'ticket', id, label: tk.subject }} />
            {!closed && (
              <button type="button" aria-label={`${t('workspace.merge')} · ⌘⇧M`} title={`${t('workspace.merge')} · ⌘⇧M`} aria-expanded={mergeOpen} onClick={() => setMergeOpen((v) => !v)} className="flex size-9 items-center justify-center rounded-[10px] border border-ring-control bg-surface text-slate-strong"><ReplyIcon size={16} aria-hidden /></button>
            )}
            {!closed && (
              <button type="button" aria-label={t('workspace.linkTicket')} title={t('workspace.linkTicket')} onClick={() => { setTab('linked'); setAddingChild(true); }} className="flex size-9 items-center justify-center rounded-[10px] border border-ring-control bg-surface text-slate-strong"><LinkIcon size={16} aria-hidden /></button>
            )}
          </div>
        </div>
        <nav aria-label={t('workspace.stage')} className="flex gap-1.5 pt-4">
          {STAGES.map((s, i) => {
            const cur = i === stage;
            const past = stage >= 0 && i < stage;
            return (
              <button key={s} type="button" aria-current={cur ? 'step' : 'false'} disabled={closed && !cur} onClick={() => !cur && patch.mutate({ status: s })} className="flex flex-1 flex-col gap-1.5 text-left">
                <span className="flex h-1 items-end"><span className={cn('block w-full rounded-[1px]', cur ? 'h-1 bg-jade' : cn('h-0.5', past ? 'bg-slate-strong' : 'bg-ring-control'))} /></span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[12.5px]">
                  {past && <CheckIcon size={12} aria-hidden className="text-slate-strong" />}
                  <span className={cur ? 'font-semibold text-ink' : 'text-slate'}>{t(`stage.${s}`)}</span>
                </span>
              </button>
            );
          })}
        </nav>
        <SlaBand id={id} ticket={tk} />
        <div className="mt-4 border-b border-divider">
          <ViewTabs label={t('workspace.thread')} value={tab} onChange={setTab} tabs={[
            { id: 'conversation', label: t('workspace.tabs.conversation'), count: msgs.length || undefined },
            { id: 'overview', label: t('workspace.tabs.overview') },
            { id: 'linked', label: t('workspace.tabs.linked'), count: (children.data?.length ?? 0) + (tk.parentTicketId ? 1 : 0) || undefined },
            { id: 'activity', label: t('workspace.tabs.activity'), count: timeline.data?.length || undefined },
          ]} />
        </div>
      </div>
      {mergeOpen && !closed && (
        <div className="mx-7 mt-3 flex flex-col gap-2 rounded-[12px] p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
          <Eyebrow>{t('workspace.merge')}</Eyebrow>
          <p className="m-0 text-[12.5px] text-slate">{t('workspace.mergeHint')}</p>
          <div className="flex items-center gap-2">
            <input aria-label={t('workspace.mergeInto')} placeholder={t('workspace.mergeInto')} value={mergeInto} onChange={(e) => setMergeInto(e.target.value.trim())} className="h-[30px] flex-1 rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none" />
            <button type="button" disabled={!/^[0-9a-f-]{36}$/i.test(mergeInto) || merge.isPending} onClick={() => merge.mutate(undefined)} className="h-[30px] rounded-[8px] border border-ring-control px-3 text-[13px] font-medium disabled:opacity-60">{t('workspace.mergeAction')}</button>
          </div>
        </div>
      )}
      <div className="grid grid-cols-[300px_minmax(0,1fr)_290px] items-start">
        <aside aria-label={t('workspace.facts')} className="min-h-[600px] border-r border-ring py-1 pl-7 pr-6">
          <section className="flex flex-col border-b border-divider pb-1.5 pt-3.5">
            <Eyebrow className="pb-1.5">{t('workspace.about')}</Eyebrow>
            <Fact label={t('col.requester')}>{contactName && <span className="inline-flex h-6 items-center gap-1.5 pl-0.5 pr-2 text-[13px] font-medium"><Disc name={contactName} />{contactName}</span>}</Fact>
            <Fact label={t('workspace.channel')}>{chName(tk.channel)}</Fact>
            <Fact label={t('columns.priority')}>
              <DropdownMenu
                trigger={<button type="button" aria-label={t('columns.priority')} className="inline-flex items-center gap-2 text-[14px]"><PriorityBars level={priorityLevel(tk.priority)} label={t('priorityLabel', { priority: t(`priority.${tk.priority}`) })} /><span className="text-slate-strong">{t(`priority.${tk.priority}`)}</span></button>}
                items={TICKET_PRIORITIES.map((p) => ({ label: t(`priority.${p}`), icon: p === tk.priority ? <CheckIcon size={14} aria-hidden /> : undefined, onSelect: () => patch.mutate({ priority: p }) }))}
              />
            </Fact>
          </section>
          <section className="flex flex-col border-b border-divider pb-1.5 pt-3.5">
            <Eyebrow className="pb-1.5">{t('workspace.routing')}</Eyebrow>
            <Fact label={t('col.queue')}>{tk.queueId ? queueNames.get(tk.queueId) : null}</Fact>
            <Fact label={t('col.assignee')}>{assignee.data && <span className="inline-flex h-6 items-center gap-1.5 pl-0.5 pr-2 text-[13px] font-medium"><Disc name={assignee.data.label} />{assignee.data.label}</span>}</Fact>
          </section>
          <section className="flex flex-col pb-1.5 pt-3.5">
            <Eyebrow className="pb-1.5">{t('workspace.system')}</Eyebrow>
            <Fact label={t('workspace.created')}><span className="inline-flex items-center gap-1.5"><Ch size={14} aria-hidden className="text-slate-strong" />{t('workspace.createdVia', { channel: chName(tk.channel), time: hhmm(tk.createdAt) })}</span></Fact>
          </section>
        </aside>
        <section className="flex min-w-0 flex-col" aria-label={t('workspace.thread')}>
          {tab === 'conversation' && (
            <>
              <div className="flex flex-col gap-3.5 px-6 py-4">
                {msgs.map((m, i) => (<div key={m.id} className="contents">{i === 0 || new Date(m.createdAt).toDateString() !== new Date(msgs[i - 1]!.createdAt).toDateString() ? <div className="flex items-center gap-2.5"><span className="h-px flex-1 bg-divider" /><Eyebrow>{new Date(m.createdAt).toDateString() === new Date().toDateString() ? t('workspace.today') : new Date(m.createdAt).toLocaleDateString()}</Eyebrow><span className="h-px flex-1 bg-divider" /></div> : null}{m.kind === 'system' ? (
                  <div key={m.id} className="inline-flex items-center gap-2 self-center text-[12.5px] text-slate"><span className="h-px w-6 bg-divider" />{m.bodyText}<span className="h-px w-6 bg-divider" /></div>
                ) : m.kind === 'internal' ? (
                  <div key={m.id} className="flex flex-col gap-1 rounded-r-[8px] bg-champagne-tint px-3 py-2 shadow-[inset_2px_0_0_var(--k-champagne)]">
                    <span className="flex items-center gap-2 text-[12px] text-champagne-text"><strong className="text-[11px] font-bold tracking-[0.06em]">{t('workspace.internalLabel')}</strong><span className="text-slate-strong">{t('workspace.noteMeta', { name: m.authorName ?? t('workspace.agent'), time: hhmm(m.createdAt) })}</span></span>
                    <span className="whitespace-pre-wrap text-[14px] leading-[1.55]">{m.bodyText}</span>
                  </div>
                ) : (
                  <div key={m.id} className={cn('flex max-w-[78%] flex-col gap-[3px]', m.direction === 'inbound' ? 'self-start' : 'self-end')}>
                    <span className={cn('flex items-center gap-1.5 text-[12px] text-slate', m.direction !== 'inbound' && 'justify-end')}>
                      <span className="font-medium text-slate-strong">{m.authorName ?? (m.direction === 'inbound' ? t('workspace.customer') : t('workspace.agent'))}</span>
                      <span>{hhmm(m.createdAt)}</span>
                      {m.delivery === 'failed' && <span className="font-medium text-status-critical-text">{t('workspace.deliveryFailed')}</span>}
                    </span>
                    <div className={cn('whitespace-pre-wrap py-0.5 pl-3 text-[14px] leading-[1.55]', m.direction === 'inbound' ? 'shadow-[inset_2px_0_0_var(--k-ring-control)]' : 'shadow-[inset_2px_0_0_var(--k-jade)]')}>{m.bodyText}</div>
                  </div>
                )}</div>))}
              </div>
              {!closed && (
                <div className="relative mx-4 mb-3.5 flex flex-col rounded-[12px] bg-surface shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
                  {macroHits.length > 0 && (
                    <div role="listbox" aria-label={t('workspace.macros')} className="absolute inset-x-0 bottom-[calc(100%+4px)] z-[3] flex flex-col gap-0.5 rounded-[12px] bg-surface p-2 shadow-[0_0_0_1px_var(--k-ring),var(--k-shadow-overlay)]">
                      <Eyebrow className="px-2 pb-1">{t('workspace.macrosFor', { q: slash![1]! })}</Eyebrow>
                      {macroHits.map((m) => <button key={m.id} role="option" aria-selected="false" type="button" onClick={() => macro.mutate(m.id)} className="flex h-8 items-center rounded-[6px] px-2 text-left text-[13px] hover:bg-surface-sunken">{m.name}</button>)}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 border-b border-divider px-2 py-1.5">
                    <span className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-ring-control px-2 text-[13px] font-medium"><Ch size={14} aria-hidden />{chName(tk.channel)}</span>
                    <span className="mx-0.5 h-[18px] w-px bg-divider" />
                    <button type="button" aria-pressed={kind === 'public'} onClick={() => setKind('public')} className={cn('h-7 rounded-[7px] px-2.5 text-[13px]', kind === 'public' ? 'bg-divider font-semibold text-ink' : 'font-medium text-slate-strong')}>{t('workspace.publicReply')}</button>
                    <button type="button" aria-pressed={kind === 'internal'} onClick={() => setKind('internal')} className={cn('h-7 rounded-[7px] px-2.5 text-[13px]', kind === 'internal' ? 'bg-divider font-semibold text-ink' : 'font-medium text-slate-strong')}>{t('workspace.internalNote')}</button>
                  </div>
                  <textarea id="ticket-composer" aria-label={t('workspace.compose')} rows={3} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-12 resize-none bg-transparent px-3 py-2.5 text-[14px] leading-[1.55] outline-none placeholder:text-slate" placeholder={t('workspace.placeholder')} />
                  <div className="flex items-center gap-1 px-2 pb-2 pt-1">
                    <span className="ml-1 text-[12px] text-slate"><span className={kbd}>/</span> {t('workspace.canned')}</span>
                    <span className="flex-1" />
                    <button type="button" disabled={!body.trim() || reply.isPending} onClick={() => reply.mutate(undefined)} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-jade px-3 text-[13.5px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:opacity-60">{kind === 'public' ? t('workspace.send') : t('workspace.addNote')}<span className="font-mono text-[11px] font-medium opacity-70">⌘↵</span></button>
                  </div>
                </div>
              )}
            </>
          )}
          {tab === 'overview' && (
            <div className="flex flex-col gap-1 px-6 py-4 text-[14px]">
              {tk.description ? <p className="m-0 whitespace-pre-wrap leading-[1.55]">{tk.description}</p> : <p className="m-0 text-slate">{t('workspace.noDescription')}</p>}
            </div>
          )}
          {tab === 'linked' && (
            <div className="flex flex-col gap-1 px-6 py-4">
              {tk.parentTicketId && <Link href={`/${tenant}/service/${tk.parentTicketId}`} className="flex min-h-[26px] items-center gap-2 text-[13px] text-ink no-underline"><LinkIcon size={14} aria-hidden className="text-slate-strong" /><span className="flex-1">{t('workspace.parent')}</span></Link>}
              {(children.data ?? []).map((c) => <Link key={c.id} href={`/${tenant}/service/${c.id}`} className="flex min-h-[26px] items-center gap-2 text-[13px] text-ink no-underline"><LinkIcon size={14} aria-hidden className="text-slate-strong" /><span className="flex-1 truncate">TK-{c.number} · {c.subject}</span><span className="text-[12px] text-slate">{t('workspace.child')}</span></Link>)}
              {!tk.parentTicketId && !children.data?.length && !addingChild && <p className="m-0 text-[13px] text-slate">{t('workspace.noLinked')}</p>}
              {addingChild && (
                <div className="flex items-center gap-2 pt-2">
                  <input autoFocus aria-label={t('workspace.childSubject')} placeholder={t('workspace.childSubject')} value={childSubject} onChange={(e) => setChildSubject(e.target.value)} className="h-[30px] flex-1 rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none" />
                  <button type="button" disabled={!childSubject.trim() || addChild.isPending} onClick={() => addChild.mutate(undefined)} className="h-[30px] rounded-[8px] border border-ring-control px-3 text-[13px] font-medium disabled:opacity-60">{t('workspace.addChild')}</button>
                </div>
              )}
            </div>
          )}
          {tab === 'activity' && (
            <ol className="m-0 flex list-none flex-col gap-3 px-6 py-4">
              {(timeline.data ?? []).map((e) => (
                <li key={e.id} className="flex gap-3 text-[13px]">
                  <span className="mt-1.5 size-1.5 flex-none rounded-full bg-text-disabled" />
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span><strong className="font-medium">{e.actor?.name ?? t('workspace.system')}</strong> <span className="text-slate-strong">{e.properties?.label ?? e.name}</span></span>
                    {e.properties?.diff && Object.entries(e.properties.diff).map(([k, v]) => <span key={k} className="text-[12.5px] text-slate">{k}: {String(v.before ?? '—')} → {String(v.after ?? '—')}</span>)}
                    <time className="text-[12px] text-slate">{f.relative(e.happenedAt)}</time>
                  </div>
                </li>
              ))}
              {!timeline.data?.length && <li className="text-[13px] text-slate">{t('workspace.noActivity')}</li>}
            </ol>
          )}
        </section>
        <aside className="flex flex-col py-1 pl-0 pr-5" aria-label={t('workspace.context')}>
          <section className="flex flex-col gap-1.5 border-b border-divider px-4 py-3.5">
            <span className="flex items-center gap-2"><Eyebrow>{t('workspace.linked')}</Eyebrow><span className="text-[12px] tabular-nums text-slate">{(children.data?.length ?? 0) + (tk.parentTicketId ? 1 : 0)}</span></span>
            {(children.data ?? []).map((c) => <Link key={c.id} href={`/${tenant}/service/${c.id}`} className="flex items-center gap-2 text-[13px] text-ink no-underline"><SmsIcon size={14} aria-hidden className="text-slate-strong" /><span className="truncate">TK-{c.number} · {c.subject}</span></Link>)}
          </section>
          {contactName && (
            <section className="flex flex-col gap-1.5 border-b border-divider px-4 py-3.5">
              <span className="flex items-center gap-2"><Eyebrow>{t('workspace.customer')}</Eyebrow></span>
              <span className="inline-flex items-center gap-2 text-[13px] font-medium"><Disc name={contactName} />{contactName}</span>
              <div className="flex justify-between text-[13px]"><span className="text-slate">{t('workspace.pastTickets')}</span><span className="tabular-nums">{Math.max(0, (past.data?.length ?? 1) - 1)}</span></div>
              {survey.data?.score != null && <div className="flex justify-between text-[13px]"><span className="text-slate">{t('workspace.lastSurvey')}</span><span className="tabular-nums">{survey.data.score}</span></div>}
            </section>
          )}
          <section className="flex flex-col gap-1.5 px-4 py-3.5">
            <span className="flex items-center gap-2"><KnowledgeBaseIcon size={14} aria-hidden className="text-slate-strong" /><Eyebrow>{t('workspace.suggested')}</Eyebrow><span className="text-[12px] tabular-nums text-slate">{suggestions.data?.length ?? 0}</span></span>
            {suggestions.data?.length ? suggestions.data.map((h) => (
              <div key={h.articleId} className="flex items-center gap-2 text-[13px]">
                <Link href={`/${tenant}/objects/knowledgeArticle/${h.articleId}`} className="flex min-w-0 flex-1 items-center gap-2 text-ink no-underline"><KnowledgeBaseIcon size={14} aria-hidden className="text-slate-strong" /><span className="min-w-0 flex-1 truncate">{h.title}</span></Link>
                <button type="button" aria-pressed={linked.data?.includes(h.articleId) ?? false} disabled={toggleLink.isPending} onClick={() => toggleLink.mutate({ articleId: h.articleId, on: linked.data?.includes(h.articleId) ?? false })} className="flex-none text-[12px] font-semibold text-jade-link disabled:opacity-50">{linked.data?.includes(h.articleId) ? t('workspace.linkedArticle') : t('workspace.linkArticle')}</button>
              </div>
            )) : <p className="m-0 text-[13px] text-slate">{t('workspace.noSuggested')}</p>}
          </section>
        </aside>
      </div>
    </main>
  );
}
