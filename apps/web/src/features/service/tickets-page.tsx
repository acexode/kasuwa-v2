'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  AddTaskIcon, Button, Card, Field, Input, SearchIcon, Select, Skeleton, SplitButton, Textarea, UssdIcon, cn,
  CallIcon, ConversationsIcon, EmailIcon, SmsIcon, WebchatIcon, type IconComponent,
} from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useTitles } from '@/features/fields';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { countdown, TICKET_PRIORITIES, useServiceAction, useServiceQuery, type Ticket } from './hooks';
import { DotTag, Disc, Eyebrow, PageHead, PriorityBars, ViewTabs, priorityLevel, statusTone } from './ui';

type FilterKey = 'open' | 'mine' | 'unassigned' | 'soon' | 'awaiting' | 'breached' | 'solved' | 'all';

/** Filter DSL for each tab. Kept next to the page so the tab list and the query cannot drift apart. */
export function filterFor(key: FilterKey, memberId: string | null, now = Date.now()): Record<string, unknown> {
  const open = { status: { in: ['new', 'open', 'pending', 'on_hold'] } };
  switch (key) {
    case 'open': return open;
    case 'mine': return { and: [open, { assigneeId: { eq: memberId ?? '00000000-0000-0000-0000-000000000000' } }] };
    case 'unassigned': return { and: [open, { assigneeId: { isEmpty: true } }] };
    case 'soon': return { and: [open, { resolutionDueAt: { lte: new Date(now + 3600_000).toISOString() } }] };
    case 'awaiting': return { status: { eq: 'pending' } };
    case 'breached': return { and: [open, { slaBreached: { eq: true } }] };
    case 'solved': return { status: { in: ['solved', 'closed'] } };
    default: return {};
  }
}

const TABS: FilterKey[] = ['mine', 'unassigned', 'soon', 'awaiting', 'solved'];
const CH_ICON: Record<string, IconComponent> = { whatsapp: ConversationsIcon, sms: SmsIcon, email: EmailIcon, web: WebchatIcon, webchat: WebchatIcon, ussd: UssdIcon, voice: CallIcon, phone: CallIcon };
const COLS = 'grid-cols-[72px_minmax(240px,1fr)_176px_118px_140px_112px_132px_44px_92px]';
const TICKET_CODE = (n: number) => `TK-${n}`;

/** SLA state for the resolution milestone: label, tone and how much of the window is used. */
export function slaCell(tk: Ticket, now: number): { label: string; tone: 'ok' | 'risk' | 'breached'; pct: number } | null {
  if (['solved', 'closed'].includes(tk.status) || !tk.resolutionDueAt) return null;
  const due = new Date(tk.resolutionDueAt).getTime();
  const start = new Date(tk.createdAt).getTime();
  const c = countdown(tk.resolutionDueAt, now);
  if (!c) return null;
  const pct = Math.min(100, Math.max(0, ((now - start) / Math.max(1, due - start)) * 100));
  if (tk.slaBreached || c.overdue) return { label: `${c.label}`, tone: 'breached', pct: 100 };
  return { label: c.label, tone: pct >= 75 ? 'risk' : 'ok', pct };
}

function Row({ tk, names, now }: { tk: Ticket; names: { contact?: string; queue?: string; assignee?: string }; now: number }) {
  const t = useTranslations('service');
  const f = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const sla = slaCell(tk, now);
  const Ch = CH_ICON[tk.channel?.toLowerCase()] ?? WebchatIcon;
  return (
    <div role="row" className={cn('grid h-[var(--k-row-h,44px)] border-b border-divider bg-surface text-[14px]', COLS)}>
      <div role="gridcell" className="flex min-w-0 items-center gap-2.5 pl-3.5 pr-3"><span className="w-4 flex-none" /><PriorityBars level={priorityLevel(tk.priority)} label={t('priorityLabel', { priority: t(`priority.${tk.priority}`) })} /></div>
      <div role="gridcell" className="flex min-w-0 items-center gap-2 border-r border-ring-control px-3">
        <Link href={`/${tenant}/service/${tk.id}`} className="flex min-w-0 items-baseline gap-2 text-ink no-underline">
          <span className="flex-none font-mono text-[12px] text-slate">{TICKET_CODE(tk.number)}</span>
          <span className="truncate font-semibold">{tk.subject}</span>
        </Link>
      </div>
      <div role="gridcell" className="flex min-w-0 items-center gap-2 px-3">{names.contact && <><Disc name={names.contact} /><span className="truncate">{names.contact}</span></>}</div>
      <div role="gridcell" className="flex min-w-0 items-center px-3"><span className="truncate text-slate-strong">{names.queue}</span></div>
      <div role="gridcell" className="flex min-w-0 items-center gap-2 px-3">{names.assignee && <><Disc name={names.assignee} /><span className="truncate">{names.assignee}</span></>}</div>
      <div role="gridcell" className="flex min-w-0 items-center px-3">
        {sla && (
          <span role="timer" className="flex w-full flex-col gap-1">
            <span className={cn('whitespace-nowrap font-mono text-[12px] font-semibold tabular-nums', sla.tone === 'breached' ? 'text-status-critical-text' : sla.tone === 'risk' ? 'text-champagne-text' : 'text-slate-strong')}>
              {sla.tone === 'breached' ? t('breachedFor', { time: sla.label }) : t('left', { time: sla.label })}
            </span>
            <span className="block h-0.5 bg-divider"><span style={{ width: `${sla.pct}%` }} className={cn('block h-0.5', sla.tone === 'breached' ? 'bg-status-critical' : sla.tone === 'risk' ? 'bg-champagne' : 'bg-jade')} /></span>
          </span>
        )}
      </div>
      <div role="gridcell" className="flex min-w-0 items-center px-3"><DotTag tone={statusTone(tk.status)}>{t(`status.${tk.status}`)}</DotTag></div>
      <div role="gridcell" className="flex min-w-0 items-center px-3"><span title={tk.channel} className="inline-flex text-slate-strong"><Ch size={16} aria-hidden /></span></div>
      <div role="gridcell" className="flex min-w-0 items-center px-3"><span className="text-[13px] tabular-nums text-slate-strong">{f.relative(tk.updatedAt)}</span></div>
    </div>
  );
}

function NewTicket({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useTranslations('service.create');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [priority, setPriority] = useState('normal');
  const create = useServiceAction(
    () => api.post<{ data: Ticket }>('/tickets', { subject, description: description || undefined, requesterEmail: email || undefined, priority }),
    { success: t('created'), onDone: (r) => { setSubject(''); setDescription(''); setEmail(''); onCreated(r.data.id); } },
  );
  return (
    <Card className="mx-6 mb-3 flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('title')}</h2>
      <Field label={t('subject')}>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
      <Field label={t('requesterEmail')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      <Field label={t('priority')}>{(id) => <Select id={id} value={priority} onValueChange={setPriority} options={TICKET_PRIORITIES.map((p) => ({ value: p, label: p }))} />}</Field>
      <Field label={t('description')}>{(id) => <Textarea id={id} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      <div><Button variant="primary" disabled={!subject.trim() || create.isPending} onClick={() => create.mutate(undefined)}>{t('submit')}</Button></div>
    </Card>
  );
}

export function TicketsPage() {
  const t = useTranslations('service');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const auth = useAuth();
  const memberId = auth.state.me?.memberships.find((m) => m.slug === tenant)?.memberId ?? null;
  const [tab, setTab] = useState<FilterKey>('mine');
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const now = Date.now();
  const query = (k: FilterKey) => `/records/ticket?filter=${encodeURIComponent(JSON.stringify(filterFor(k, memberId, now - (now % 60_000))))}&sort=resolutionDueAt:asc&limit=100`;
  const lists = { mine: useServiceQuery<Ticket[]>(query('mine'), 'mine'), unassigned: useServiceQuery<Ticket[]>(query('unassigned'), 'unassigned'), soon: useServiceQuery<Ticket[]>(query('soon'), 'soon'), awaiting: useServiceQuery<Ticket[]>(query('awaiting'), 'awaiting'), solved: useServiceQuery<Ticket[]>(query('solved'), 'solved') } as const;
  const open = useServiceQuery<Ticket[]>(query('open'), 'open');
  const active = lists[tab as keyof typeof lists] ?? lists.mine;
  const rows = useMemo(() => (active.data ?? []).filter((x) => !q || x.subject.toLowerCase().includes(q.toLowerCase()) || TICKET_CODE(x.number).toLowerCase().includes(q.toLowerCase())), [active.data, q]);
  const contacts = useTitles({ kind: 'record', object: 'person' }, [...new Set(rows.map((r) => r.contactId).filter((x): x is string => !!x))]);
  const queues = useTitles({ kind: 'record', object: 'ticketQueue' }, [...new Set([...(open.data ?? []), ...rows].map((r) => r.queueId).filter((x): x is string => !!x))]);
  const members = useTitles({ kind: 'member' }, [...new Set(rows.map((r) => r.assigneeId).filter((x): x is string => !!x))]);
  const health = useMemo(() => {
    const by = new Map<string, { total: number; risk: number; breached: number }>();
    for (const tk of open.data ?? []) {
      if (!tk.queueId) continue;
      const e = by.get(tk.queueId) ?? { total: 0, risk: 0, breached: 0 };
      e.total++;
      const s = slaCell(tk, now);
      if (s?.tone === 'breached') e.breached++; else if (s?.tone === 'risk') e.risk++;
      by.set(tk.queueId, e);
    }
    return [...by.entries()];
  }, [open.data, now]);
  const breached = rows.filter((r) => slaCell(r, now)?.tone === 'breached').length;
  const atRisk = rows.filter((r) => slaCell(r, now)?.tone === 'risk').length;
  const assignees = new Set(rows.map((r) => r.assigneeId).filter(Boolean)).size;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <header className="flex flex-col px-6 pt-5">
        <PageHead title={t('title')} count={open.data ? t('openCount', { count: open.data.length }) : undefined}>
          <SplitButton onClick={() => setCreating((v) => !v)} menuLabel={t('moreWays')} className="!h-10 !rounded-[12px]">
            <AddTaskIcon size={16} aria-hidden />{t('new')}<span className="font-mono text-[11px] font-medium opacity-70">C</span>
          </SplitButton>
          <AskAiButton />
        </PageHead>
      </header>
      <div className="flex items-end gap-4 border-b border-divider px-6">
        <ViewTabs
          label={t('savedViews')}
          value={tab}
          onChange={(v) => setTab(v as FilterKey)}
          tabs={TABS.map((k) => ({ id: k, label: t(`filters.${k}`), count: lists[k as keyof typeof lists].data?.length }))}
        />
      </div>
      <div className="flex items-center gap-3 px-6 py-2.5">
        <span className="flex-1" />
        <label className="flex h-[30px] w-[210px] items-center gap-2 rounded-[8px] px-2.5 text-[13.5px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
          <SearchIcon size={14} aria-hidden />
          <input aria-label={t('searchInView')} placeholder={t('searchInView')} value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-slate" />
          <span className="font-mono text-[11px]">/</span>
        </label>
      </div>
      {health.length > 0 && (
        <div aria-label={t('queueHealth')} className="flex h-9 items-center gap-[22px] overflow-hidden border-t border-divider px-6 text-[13px]">
          <Eyebrow className="flex-none">{t('queueHealth')}</Eyebrow>
          {health.map(([id, h]) => (
            <span key={id} className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-slate-strong">{queues.get(id) ?? '…'}</span>
              <span className="font-semibold tabular-nums text-ink">{h.total}</span><span className="text-text-disabled">·</span>
              <span className="font-semibold tabular-nums text-champagne-text">{h.risk}</span><span className="text-text-disabled">·</span>
              <span className={cn('font-semibold tabular-nums', h.breached ? 'text-status-critical-text' : 'text-slate')}>{h.breached}</span>
            </span>
          ))}
        </div>
      )}
      {creating && <NewTicket onCreated={(id) => router.push(`/${tenant}/service/${id}`)} />}
      <div className="min-h-0 flex-1 overflow-auto">
        {active.isLoading ? <Skeleton className="m-6 h-40" /> : (
          <div role="grid" aria-label={t('title')} className="flex flex-col border-t border-ring">
            <div role="row" className={cn('grid border-b border-ring bg-surface-sunken', COLS)}>
              {([['pri', 'pl-10'], ['subject', 'border-r border-ring-control'], ['requester', ''], ['queue', ''], ['assignee', ''], ['sla', ''], ['status', ''], ['ch', ''], ['updated', '']] as const).map(([k, cls]) => (
                <div key={k} role="columnheader" className={cn('flex h-9 items-center gap-1.5 whitespace-nowrap px-3 text-[12px] font-medium uppercase tracking-[0.06em]', k === 'sla' ? 'text-ink' : 'text-slate', cls)}>{t(`col.${k}`)}</div>
              ))}
            </div>
            {rows.length === 0 ? <p className="p-4 text-slate">{t('empty')}</p> : rows.map((tk) => (
              <Row key={tk.id} tk={tk} now={now} names={{ contact: tk.contactId ? contacts.get(tk.contactId) : undefined, queue: tk.queueId ? queues.get(tk.queueId) : undefined, assignee: tk.assigneeId ? members.get(tk.assigneeId) : undefined }} />
            ))}
            <div className={cn('grid h-[34px] border-t border-ring bg-surface-sunken text-[12px] text-slate', COLS)}>
              <span className="col-span-2 flex items-center border-r border-ring-control pl-10">{t('count')}&nbsp;<strong className="font-semibold tabular-nums text-ink">{t('ticketCount', { count: rows.length })}</strong></span>
              <span /><span />
              <span className="flex items-center px-3">{t('assigneeCount', { count: assignees })}</span>
              <span className="flex items-center whitespace-nowrap px-3"><span className="font-semibold text-status-critical-text">{breached}</span>&nbsp;{t('breachedWord')} ·&nbsp;<span className="font-semibold text-champagne-text">{atRisk}</span>&nbsp;{t('atRiskWord')}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
