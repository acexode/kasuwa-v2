'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import {
  CheckIcon, ConversationsIcon, EmailIcon, KnowledgeBaseIcon, PauseIcon, ReplyIcon, DropdownMenu, Skeleton, SmsIcon, UssdIcon, WebchatIcon, CallIcon, LinkIcon, PlusIcon, ClockIcon, cn,
  type IconComponent,
  Textarea
} from '@kasuwa/ui';
import { api } from '@/lib/api';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useTimeline } from '@/features/activities/api';
import { useTitle, useTitles } from '@/features/fields';
import { useFormat } from '@/lib/preferences';
import { Crumbs, RelayPage, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { DCard, DetailGrid, Fact, FactGroup, FactsCard, FeedItem, HeadCard, linkBtn, recordLinkCls, StageStrip, type Stage } from '@/features/relay/detail-ui';
import { countdown, TICKET_PRIORITIES, useServiceAction, useServiceQuery, type Ticket } from './hooks';
import { Disc, Eyebrow, PriorityBars, priorityLevel } from './ui';
import { EntitlementsCard } from './entitlements-card';
import { AssignMenu, TicketMoreMenu } from './ticket-actions';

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
const STATUS_PILL: Record<string, PillTone> = { new: 'champagne', open: 'neutral', pending: 'champagne', on_hold: 'neutral', solved: 'jade', closed: 'neutral' };

/** First response and resolution against their targets: the service levels card. */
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
            {s.status === 'paused' && <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full bg-divider px-2 font-semibold text-slate-strong"><PauseIcon size={12} aria-hidden />{t('slaState.paused')}</span>}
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
    <section aria-label={t('slaTitle')} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-8 rounded-card bg-surface px-5 py-4 shadow-[0_0_0_1px_var(--k-ring)] max-sm:grid-cols-1 max-sm:gap-4">
      {cell('first_response')}
      {cell('resolution')}
    </section>
  );
}

function Person({ name }: { name: string }) {
  return <span className={recordLinkCls}><Disc name={name} size={24} className="text-[12px] font-semibold" />{name}</span>;
}

export function TicketWorkspace({ id }: { id: string }) {
  const t = useTranslations('service');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const ticket = useServiceQuery<Ticket>(`/records/ticket/${id}`);
  const thread = useServiceQuery<Message[]>(`/tickets/${id}/thread`);
  const macros = useServiceQuery<Macro[]>('/macros?active=true');
  const suggestions = useServiceQuery<Hit[]>(`/tickets/${id}/suggested-articles`);
  const linked = useServiceQuery<string[]>(`/tickets/${id}/articles`, 'linked');
  const sla = useServiceQuery<Sla[]>(`/tickets/${id}/sla`);
  const toggleLink = useServiceAction((v: { articleId: string; on: boolean }) => (v.on ? api.delete(`/tickets/${id}/articles/${v.articleId}`) : api.post(`/tickets/${id}/articles`, { articleId: v.articleId })));
  const children = useServiceQuery<Ticket[]>(`/tickets/${id}/children`);
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<'public' | 'internal'>('public');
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
  const linkedIds = linked.data ?? [];
  const articleNames = useTitles(linkedIds.length ? { kind: 'record', object: 'knowledgeArticle' } : null, linkedIds);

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
  const priority = t(`priority.${tk.priority}`);
  const code = `TK-${tk.number}`;
  const resolution = sla.data?.find((x) => x.kind === 'resolution');
  const left = resolution && (resolution.status === 'running' || resolution.status === 'paused') ? countdown(resolution.dueAt, Date.now()) : null;
  const figure = resolution ? (left ? (left.overdue ? t('workspace.overdue', { time: left.label }) : t('workspace.left', { time: left.label })) : t(`workspace.slaState.${resolution.status}`)) : '—';
  const stageSub = (s: (typeof STAGES)[number]) => (s === tk.status ? t('workspace.stageNow', { time: f.relative(tk.updatedAt) }) : '');
  const stages: Stage[] = STAGES.map((s, i) => ({ key: s, label: t(`stage.${s}`), sub: stageSub(s) || ' ', state: i === stage ? 'current' : stage >= 0 && i < stage ? 'done' : 'todo' }));
  const childCount = (children.data?.length ?? 0) + (tk.parentTicketId ? 1 : 0);

  const context = (
    <>
      {contactName && <><Person name={contactName} /><span aria-hidden className="text-text-disabled"> · </span></>}
      {tk.queueId && queueNames.get(tk.queueId) && <>{t('workspace.queueName', { name: queueNames.get(tk.queueId)! })}<span aria-hidden className="text-text-disabled"> · </span></>}
      <span className="inline-flex items-center gap-2 align-middle"><PriorityBars level={priorityLevel(tk.priority)} label={t('priorityLabel', { priority })} /><span>{priority}</span></span>
      {assignee.data && <><span aria-hidden className="text-text-disabled"> · </span>{t('workspace.assignedTo', { name: assignee.data.label })}</>}
      <span aria-hidden className="text-text-disabled"> · </span>{chName(tk.channel)}
    </>
  );

  const feed: { key: string; icon: ReactNode; title: ReactNode; sub: string }[] = (timeline.data ?? []).map((e) => ({
    key: e.id,
    icon: <ClockIcon size={14} strokeWidth={2} />,
    title: <><strong className="font-medium">{e.actor?.name ?? t('workspace.system')}</strong> <span className="text-slate-strong">{e.properties?.label ?? e.name}</span></>,
    sub: [f.relative(e.happenedAt), ...(e.properties?.diff ? Object.entries(e.properties.diff).map(([k, v]) => `${k}: ${String(v.before ?? '—')} → ${String(v.after ?? '—')}`) : [])].join(' · '),
  }));

  return (
    <RelayPage>
      <Crumbs items={[t('service'), { label: t('title'), href: `/${tenant}/service` }, code]} />
      <HeadCard
        eyebrowText={t('workspace.eyebrow', { code })}
        title={tk.subject}
        pill={{ tone: STATUS_PILL[tk.status] ?? 'neutral', text: (STAGES as readonly string[]).includes(tk.status) ? t(`stage.${tk.status}`) : t('workspace.onHold') }}
        context={context}
        figureLabel={t('workspace.resolutionFigure')}
        figure={figure}
        actions={
          <>
            <button type="button" disabled={closed} onClick={() => { setKind('public'); document.getElementById('ticket-composer')?.focus(); }} className={relPrimary}><ReplyIcon size={16} strokeWidth={2} aria-hidden />{t('workspace.reply')}<span className="font-mono text-[11px] font-medium opacity-70">R</span></button>
            {!closed && <button type="button" aria-expanded={mergeOpen} aria-label={`${t('workspace.merge')} · ⌘⇧M`} title={`${t('workspace.merge')} · ⌘⇧M`} onClick={() => setMergeOpen((v) => !v)} className={relBtn}><ReplyIcon size={16} strokeWidth={2} aria-hidden />{t('workspace.merge')}</button>}
            {!closed && <button type="button" aria-label={t('workspace.linkTicket')} title={t('workspace.linkTicket')} onClick={() => setAddingChild(true)} className={relBtn}><LinkIcon size={16} strokeWidth={2} aria-hidden />{t('workspace.linkTicket')}</button>}
            {!closed && <AssignMenu ticketId={id} />}
            <AskAiButton record={{ object: 'ticket', id, label: tk.subject }} />
            <TicketMoreMenu ticketId={id} messages={msgs} disabled={closed} onSplit={(newId) => router.push(`/${tenant}/service/${newId}`)} />
          </>
        }
      >
        <StageStrip stages={stages} label={t('workspace.stage')} onSelect={(s) => { if (s !== tk.status && !closed) patch.mutate({ status: s }); }} />
      </HeadCard>

      {mergeOpen && !closed && (
        <DCard title={t('workspace.merge')} gap={2}>
          <p className="m-0 text-[12.5px] text-slate">{t('workspace.mergeHint')}</p>
          <div className="flex items-center gap-2">
            <input aria-label={t('workspace.mergeInto')} placeholder={t('workspace.mergeInto')} value={mergeInto} onChange={(e) => setMergeInto(e.target.value.trim())} className="h-9 flex-1 rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
            <button type="button" disabled={!/^[0-9a-f-]{36}$/i.test(mergeInto) || merge.isPending} onClick={() => merge.mutate(undefined)} className={relBtn}>{t('workspace.mergeAction')}</button>
          </div>
        </DCard>
      )}

      <DetailGrid
        left={
          <FactsCard title={t('workspace.detailsTitle')}>
            <FactGroup title={t('workspace.about')}>
              <Fact label={t('col.requester')}>{contactName ? <Person name={contactName} /> : '—'}</Fact>
              <Fact label={t('workspace.channel')}>{chName(tk.channel)}</Fact>
              <Fact label={t('columns.priority')}>
                <DropdownMenu
                  trigger={<button type="button" aria-label={t('columns.priority')} className="inline-flex items-center gap-2 text-[14px]"><PriorityBars level={priorityLevel(tk.priority)} label={t('priorityLabel', { priority })} /><span className="text-slate-strong">{priority}</span></button>}
                  items={TICKET_PRIORITIES.map((p) => ({ label: t(`priority.${p}`), icon: p === tk.priority ? <CheckIcon size={14} aria-hidden /> : undefined, onSelect: () => patch.mutate({ priority: p }) }))}
                />
              </Fact>
            </FactGroup>
            <FactGroup title={t('workspace.routing')}>
              <Fact label={t('col.queue')}>{tk.queueId ? queueNames.get(tk.queueId) ?? '—' : '—'}</Fact>
              <Fact label={t('col.assignee')}>{assignee.data ? <Person name={assignee.data.label} /> : '—'}</Fact>
            </FactGroup>
            <FactGroup title={t('workspace.system')}>
              <Fact label={t('workspace.created')}><span className="inline-flex items-center gap-1.5"><Ch size={14} aria-hidden className="text-slate-strong" />{t('workspace.createdVia', { channel: chName(tk.channel), time: hhmm(tk.createdAt) })}</span></Fact>
            </FactGroup>
          </FactsCard>
        }
        main={
          <>
            <SlaBand id={id} ticket={tk} />
            <DCard title={t('workspace.tabs.conversation')} gap={2} action={<span className="text-[13px] text-slate tabular-nums">{msgs.length}</span>} >
              <div className="flex flex-col gap-3.5 pt-1" aria-label={t('workspace.thread')}>
                {msgs.map((m, i) => (
                  <div key={m.id} className="contents">
                    {i === 0 || new Date(m.createdAt).toDateString() !== new Date(msgs[i - 1]!.createdAt).toDateString() ? (
                      <div className="flex items-center gap-2.5"><span className="h-px flex-1 bg-divider" /><Eyebrow>{new Date(m.createdAt).toDateString() === new Date().toDateString() ? t('workspace.today') : new Date(m.createdAt).toLocaleDateString()}</Eyebrow><span className="h-px flex-1 bg-divider" /></div>
                    ) : null}
                    {m.kind === 'system' ? (
                      <div className="inline-flex items-center gap-2 self-center text-[12.5px] text-slate"><span className="h-px w-6 bg-divider" />{m.bodyText}<span className="h-px w-6 bg-divider" /></div>
                    ) : m.kind === 'internal' ? (
                      <div className="flex flex-col gap-1 rounded-r-[8px] bg-champagne-tint px-3 py-2 shadow-[inset_2px_0_0_var(--k-champagne)]">
                        <span className="flex items-center gap-2 text-[12px] text-champagne-text"><strong className="text-[11px] font-bold tracking-[0.06em]">{t('workspace.internalLabel')}</strong><span className="text-slate-strong">{t('workspace.noteMeta', { name: m.authorName ?? t('workspace.agent'), time: hhmm(m.createdAt) })}</span></span>
                        <span className="whitespace-pre-wrap text-[14px] leading-[1.55]">{m.bodyText}</span>
                      </div>
                    ) : (
                      <div className={cn('flex max-w-[78%] flex-col gap-[3px] max-sm:max-w-full', m.direction === 'inbound' ? 'self-start' : 'self-end')}>
                        <span className={cn('flex items-center gap-1.5 text-[12px] text-slate', m.direction !== 'inbound' && 'justify-end')}>
                          <span className="font-medium text-slate-strong">{m.authorName ?? (m.direction === 'inbound' ? t('workspace.customer') : t('workspace.agent'))}</span>
                          <span>{hhmm(m.createdAt)}</span>
                          {m.delivery === 'failed' && <span className="font-medium text-status-critical-text">{t('workspace.deliveryFailed')}</span>}
                        </span>
                        <div className={cn('py-0.5 pl-3 text-[14px] leading-[1.55] whitespace-pre-wrap', m.direction === 'inbound' ? 'shadow-[inset_2px_0_0_var(--k-ring-control)]' : 'shadow-[inset_2px_0_0_var(--k-jade)]')}>{m.bodyText}</div>
                      </div>
                    )}
                  </div>
                ))}
                {!msgs.length && <p className="m-0 text-md text-slate-strong">{t('workspace.noMessages')}</p>}
              </div>
              {!closed && (
                <div className="relative mt-1 flex flex-col rounded-[12px] bg-surface shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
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
                  <Textarea id="ticket-composer" aria-label={t('workspace.compose')} rows={3} value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim() && !reply.isPending) { e.preventDefault(); reply.mutate(undefined); } }} className="min-h-12 resize-none px-3 py-2.5 text-[14px] leading-[1.55]" placeholder={t('workspace.placeholder')} />
                  <div className="flex items-center gap-1 px-2 pt-1 pb-2">
                    <span className="ml-1 text-[12px] text-slate"><span className={kbd}>/</span> {t('workspace.canned')}</span>
                    <span className="flex-1" />
                    <button type="button" disabled={!body.trim() || reply.isPending} onClick={() => reply.mutate(undefined)} className={relPrimary}>{kind === 'public' ? t('workspace.send') : t('workspace.addNote')}<span className="font-mono text-[11px] font-medium opacity-70">⌘↵</span></button>
                  </div>
                </div>
              )}
            </DCard>
            <DCard title={t('workspace.descriptionTitle')} gap={2}>
              {tk.description ? <p className="m-0 text-[14px] leading-[1.55] whitespace-pre-wrap">{tk.description}</p> : <p className="m-0 text-md text-slate-strong">{t('workspace.noDescription')}</p>}
            </DCard>
          </>
        }
        right={
          <>
            <DCard title={t('workspace.requesterTitle')} gap={2}>
              {contactName ? (
                <>
                  <Person name={contactName} />
                  <div className="flex justify-between text-md"><span className="text-slate-strong">{t('workspace.pastTickets')}</span><span className="tabular-nums">{Math.max(0, (past.data?.length ?? 1) - 1)}</span></div>
                  {survey.data?.score != null && <div className="flex justify-between text-md"><span className="text-slate-strong">{t('workspace.lastSurvey')}</span><span className="tabular-nums">{survey.data.score}</span></div>}
                </>
              ) : <p className="m-0 text-md text-slate-strong">{t('workspace.noRequester')}</p>}
            </DCard>
            <EntitlementsCard companyId={tk.accountId} ticketId={id} />
            <DCard title={t('workspace.linkedArticlesTitle')} gap={1} action={<span className="text-[13px] text-slate tabular-nums">{linkedIds.length}</span>}>
              {linkedIds.length ? linkedIds.map((aid) => (
                <FeedItem key={aid} icon={<KnowledgeBaseIcon size={14} strokeWidth={2} />} title={<Link href={`/${tenant}/knowledge?article=${aid}`} className="text-ink no-underline hover:underline">{articleNames.get(aid) ?? t('workspace.article')}</Link>} />
              )) : <p className="m-0 py-1 text-md text-slate-strong">{t('workspace.noLinkedArticles')}</p>}
            </DCard>
            <DCard title={t('workspace.suggested')} gap={1} action={<span className="text-[13px] text-slate tabular-nums">{suggestions.data?.length ?? 0}</span>}>
              {suggestions.data?.length ? suggestions.data.map((h) => (
                <div key={h.articleId} className="flex items-center gap-2 py-1.5 text-[13px]">
                  <Link href={`/${tenant}/objects/knowledgeArticle/${h.articleId}`} className="flex min-w-0 flex-1 items-center gap-2 text-ink no-underline"><KnowledgeBaseIcon size={14} aria-hidden className="text-slate-strong" /><span className="min-w-0 flex-1 truncate">{h.title}</span></Link>
                  <button type="button" aria-pressed={linked.data?.includes(h.articleId) ?? false} disabled={toggleLink.isPending} onClick={() => toggleLink.mutate({ articleId: h.articleId, on: linked.data?.includes(h.articleId) ?? false })} className="flex-none text-[12px] font-semibold text-jade-link disabled:opacity-50">{linked.data?.includes(h.articleId) ? t('workspace.linkedArticle') : t('workspace.linkArticle')}</button>
                </div>
              )) : <p className="m-0 py-1 text-md text-slate-strong">{t('workspace.noSuggested')}</p>}
            </DCard>
            <DCard title={t('workspace.linked')} gap={1} action={<button type="button" className={linkBtn} onClick={() => setAddingChild(true)}><PlusIcon size={16} strokeWidth={2} aria-hidden />{t('workspace.addChild')}</button>}>
              {tk.parentTicketId && <Link href={`/${tenant}/service/${tk.parentTicketId}`} className="flex min-h-[26px] items-center gap-2 text-[13px] text-ink no-underline"><LinkIcon size={14} aria-hidden className="text-slate-strong" />{t('workspace.parent')}</Link>}
              {(children.data ?? []).map((c) => <Link key={c.id} href={`/${tenant}/service/${c.id}`} className="flex min-h-[26px] items-center gap-2 text-[13px] text-ink no-underline"><SmsIcon size={14} aria-hidden className="text-slate-strong" /><span className="truncate">TK-{c.number} · {c.subject}</span></Link>)}
              {!childCount && !addingChild && <p className="m-0 py-1 text-md text-slate-strong">{t('workspace.noLinked')}</p>}
              {addingChild && (
                <div className="flex items-center gap-2 pt-2">
                  <input autoFocus aria-label={t('workspace.childSubject')} placeholder={t('workspace.childSubject')} value={childSubject} onChange={(e) => setChildSubject(e.target.value)} className="h-8 min-w-0 flex-1 rounded-[8px] bg-transparent px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
                  <button type="button" disabled={!childSubject.trim() || addChild.isPending} onClick={() => addChild.mutate(undefined)} className={relBtn}>{t('workspace.addChild')}</button>
                </div>
              )}
            </DCard>
            <DCard title={t('workspace.tabs.activity')} gap={1}>
              {feed.length ? feed.map((e) => <FeedItem key={e.key} icon={e.icon} title={e.title} sub={e.sub} />) : <p className="m-0 py-1 text-md text-slate-strong">{t('workspace.noActivity')}</p>}
            </DCard>
          </>
        }
      />
    </RelayPage>
  );
}
