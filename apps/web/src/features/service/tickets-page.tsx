'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  AssignIcon, Breadcrumb, Button, CallIcon, Card, CheckIcon, ClockIcon, ContactsIcon, ConversationsIcon, DropdownMenu, EmailIcon, Field, GroupIcon, Input, PlusIcon, QueuesIcon, SearchIcon,
  SegmentsIcon, Select, Skeleton, SmsIcon, SortIcon, SplitButton, TableIcon, Textarea, UssdIcon, WebchatIcon, cn, type IconComponent,
} from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useTitles } from '@/features/fields';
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
type ColKey = 'requester' | 'queue' | 'assignee' | 'sla' | 'status' | 'ch' | 'updated';
const COL_W: Record<ColKey, string> = { requester: '176px', queue: '118px', assignee: '140px', sla: '112px', status: '132px', ch: '44px', updated: '92px' };
const COL_ICON: Partial<Record<ColKey, IconComponent>> = { requester: ContactsIcon, queue: QueuesIcon, assignee: AssignIcon, sla: ClockIcon, status: SegmentsIcon };
const ALL_COLS: ColKey[] = ['requester', 'queue', 'assignee', 'sla', 'status', 'ch', 'updated'];
type SortKey = 'sla' | 'updated' | 'priority' | 'number';
type GroupKey = 'none' | 'status' | 'priority' | 'queue' | 'assignee';

/** "2m ago", "3h ago", "4d ago". */
export function ago(iso: string, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}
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

function Row({ tk, names, now, cols, grid }: { tk: Ticket; names: { contact?: string; queue?: string; assignee?: string }; now: number; cols: Set<ColKey>; grid: string }) {
  const t = useTranslations('service');
  const { tenant } = useParams<{ tenant: string }>();
  const sla = slaCell(tk, now);
  const Ch = CH_ICON[tk.channel?.toLowerCase()] ?? WebchatIcon;
  return (
    <div role="row" style={{ gridTemplateColumns: grid }} className="grid h-[var(--k-row-h,44px)] border-b border-divider bg-surface text-[14px]">
      <div role="gridcell" className="flex min-w-0 items-center gap-2.5 pl-3.5 pr-3"><span className="w-4 flex-none" /><PriorityBars level={priorityLevel(tk.priority)} label={t('priorityLabel', { priority: t(`priority.${tk.priority}`) })} /></div>
      <div role="gridcell" className="flex min-w-0 items-center gap-2 border-r border-ring-control px-3">
        <Link href={`/${tenant}/service/${tk.id}`} className="flex min-w-0 items-baseline gap-2 text-ink no-underline">
          <span className="flex-none font-mono text-[12px] text-slate">{TICKET_CODE(tk.number)}</span>
          <span className="truncate font-semibold">{tk.subject}</span>
        </Link>
      </div>
      {cols.has('requester') && <div role="gridcell" className="flex min-w-0 items-center gap-2 px-3">{names.contact && <><Disc name={names.contact} /><span className="truncate">{names.contact}</span></>}</div>}
      {cols.has('queue') && <div role="gridcell" className="flex min-w-0 items-center px-3"><span className="truncate text-slate-strong">{names.queue}</span></div>}
      {cols.has('assignee') && <div role="gridcell" className="flex min-w-0 items-center gap-2 px-3">{names.assignee && <><Disc name={names.assignee} /><span className="truncate">{names.assignee}</span></>}</div>}
      {cols.has('sla') && (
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
      )}
      {cols.has('status') && <div role="gridcell" className="flex min-w-0 items-center px-3"><DotTag tone={statusTone(tk.status)}>{t(`status.${tk.status}`)}</DotTag></div>}
      {cols.has('ch') && <div role="gridcell" className="flex min-w-0 items-center px-3"><span title={tk.channel} className="inline-flex text-slate-strong"><Ch size={16} aria-hidden /></span></div>}
      {cols.has('updated') && <div role="gridcell" className="flex min-w-0 items-center px-3"><span className="whitespace-nowrap text-[13px] tabular-nums text-slate-strong">{ago(tk.updatedAt, now)}</span></div>}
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
  const [sort, setSort] = useState<SortKey>('sla');
  const [group, setGroup] = useState<GroupKey>('none');
  const [hidden, setHidden] = useState<Set<ColKey>>(new Set());
  const now = Date.now();
  const query = (k: FilterKey) => `/records/ticket?filter=${encodeURIComponent(JSON.stringify(filterFor(k, memberId, now - (now % 60_000))))}&sort=resolutionDueAt:asc&limit=100`;
  const lists = { mine: useServiceQuery<Ticket[]>(query('mine'), 'mine'), unassigned: useServiceQuery<Ticket[]>(query('unassigned'), 'unassigned'), soon: useServiceQuery<Ticket[]>(query('soon'), 'soon'), awaiting: useServiceQuery<Ticket[]>(query('awaiting'), 'awaiting'), solved: useServiceQuery<Ticket[]>(query('solved'), 'solved') } as const;
  const open = useServiceQuery<Ticket[]>(query('open'), 'open');
  const active = lists[tab as keyof typeof lists] ?? lists.mine;
  const rows = useMemo(() => {
    const filtered = (active.data ?? []).filter((x) => !q || x.subject.toLowerCase().includes(q.toLowerCase()) || TICKET_CODE(x.number).toLowerCase().includes(q.toLowerCase()));
    const due = (x: Ticket) => (x.resolutionDueAt ? new Date(x.resolutionDueAt).getTime() : Number.MAX_SAFE_INTEGER);
    const by: Record<SortKey, (a: Ticket, b: Ticket) => number> = {
      sla: (a, b) => due(a) - due(b), updated: (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      priority: (a, b) => priorityLevel(b.priority) - priorityLevel(a.priority), number: (a, b) => b.number - a.number,
    };
    return [...filtered].sort(by[sort]);
  }, [active.data, q, sort]);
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
  const cols = new Set(ALL_COLS.filter((c) => !hidden.has(c)));
  const grid = `72px minmax(240px,1fr) ${ALL_COLS.filter((c) => cols.has(c)).map((c) => COL_W[c]).join(' ')}`;
  const groupLabel = (tk: Ticket): string => {
    if (group === 'status') return t(`status.${tk.status}`);
    if (group === 'priority') return t(`priority.${tk.priority}`);
    if (group === 'queue') return (tk.queueId && queues.get(tk.queueId)) || t('none');
    if (group === 'assignee') return (tk.assigneeId && members.get(tk.assigneeId)) || t('unassigned');
    return '';
  };
  const groups = useMemo(() => {
    if (group === 'none') return [['', rows] as [string, Ticket[]]];
    const m = new Map<string, Ticket[]>();
    for (const r of rows) { const k = groupLabel(r); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()];
  }, [rows, group, queues, members]);
  const tick = <CheckIcon size={14} aria-hidden />;
  const toolbarBtn = 'inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-[8px] px-2 text-[13.5px] text-slate-strong hover:bg-surface-sunken';
  const tabLabel = t(`filters.${tab}`);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot><Breadcrumb navLabel={t('title')} items={[{ label: t('service') }, { label: t('title') }, { label: tabLabel }]} /></BreadcrumbSlot>
      <header className="flex flex-col px-6 pt-5">
        <PageHead title={t('title')} count={open.data ? t('openCount', { count: open.data.length }) : undefined}>
          <SplitButton onClick={() => setCreating((v) => !v)} menuLabel={t('moreWays')} className="!h-10 !rounded-[12px]">
            <PlusIcon size={16} aria-hidden />{t('new')}<span className="font-mono text-[11px] font-medium opacity-70">C</span>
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
        <div className="mb-[5px] ml-auto flex items-center gap-0.5">
          <DropdownMenu
            trigger={<button type="button" className={toolbarBtn}><SortIcon size={14} aria-hidden />{t('sort')}<span className="font-medium text-ink">{t(`sortBy.${sort}`)}</span></button>}
            items={(['sla', 'updated', 'priority', 'number'] as SortKey[]).map((k) => ({ label: t(`sortBy.${k}`), icon: sort === k ? tick : undefined, onSelect: () => setSort(k) }))}
          />
          <DropdownMenu
            trigger={<button type="button" className={toolbarBtn}><GroupIcon size={14} aria-hidden />{t('group')}<span className="font-medium text-ink">{t(`groupBy.${group}`)}</span></button>}
            items={(['none', 'status', 'priority', 'queue', 'assignee'] as GroupKey[]).map((k) => ({ label: t(`groupBy.${k}`), icon: group === k ? tick : undefined, onSelect: () => setGroup(k) }))}
          />
          <DropdownMenu
            trigger={<button type="button" className={toolbarBtn}><TableIcon size={14} aria-hidden />{t('fields')}</button>}
            items={ALL_COLS.map((c) => ({ label: t(`col.${c}`), icon: cols.has(c) ? tick : undefined, onSelect: () => setHidden((h) => { const n = new Set(h); if (n.has(c)) n.delete(c); else n.add(c); return n; }) }))}
          />
        </div>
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
          <span className="ml-auto text-[12px] text-slate">{t('healthLegend')}</span>
        </div>
      )}
      {creating && <NewTicket onCreated={(id) => router.push(`/${tenant}/service/${id}`)} />}
      <div className="min-h-0 flex-1 overflow-auto">
        {active.isLoading ? <Skeleton className="m-6 h-40" /> : (
          <div role="grid" aria-label={t('title')} className="flex flex-col border-t border-ring">
            <div role="row" style={{ gridTemplateColumns: grid }} className="grid border-b border-ring bg-surface-sunken">
              <div role="columnheader" className="flex h-9 items-center gap-1.5 whitespace-nowrap py-0 pl-10 pr-3 text-[12px] font-medium uppercase tracking-[0.06em] text-slate">{t('col.pri')}</div>
              <div role="columnheader" className="flex h-9 items-center gap-1.5 whitespace-nowrap border-r border-ring-control px-3 text-[12px] font-medium uppercase tracking-[0.06em] text-slate"><SmsIcon size={13} aria-hidden />{t('col.subject')}</div>
              {ALL_COLS.filter((c) => cols.has(c)).map((c) => {
                const Ic = COL_ICON[c];
                return <div key={c} role="columnheader" className={cn('flex h-9 items-center gap-1.5 whitespace-nowrap px-3 text-[12px] font-medium uppercase tracking-[0.06em]', c === 'sla' ? 'text-ink' : 'text-slate')}>{Ic && <Ic size={13} aria-hidden />}{t(`col.${c}`)}</div>;
              })}
            </div>
            {rows.length === 0 ? <p className="p-4 text-slate">{t('empty')}</p> : groups.map(([label, items]) => (
              <div key={label} className="contents">
                {group !== 'none' && <div className="flex h-8 items-center gap-2 border-b border-divider bg-surface-sunken px-3.5 text-[12.5px] font-semibold">{label}<span className="font-normal tabular-nums text-slate">{items.length}</span></div>}
                {items.map((tk) => (
                  <Row key={tk.id} tk={tk} now={now} cols={cols} grid={grid} names={{ contact: tk.contactId ? contacts.get(tk.contactId) : undefined, queue: tk.queueId ? queues.get(tk.queueId) : undefined, assignee: tk.assigneeId ? members.get(tk.assigneeId) : undefined }} />
                ))}
              </div>
            ))}
            <div style={{ gridTemplateColumns: grid }} className="grid h-[34px] border-t border-ring bg-surface-sunken text-[12px] text-slate">
              <span className="col-span-2 flex items-center border-r border-ring-control pl-10">{t('count')}&nbsp;<strong className="font-semibold tabular-nums text-ink">{t('ticketCount', { count: rows.length })}</strong></span>
              <span style={{ gridColumn: '3 / -1' }} className="flex items-center justify-end gap-6 px-3">
                <span>{t('assigneeCount', { count: assignees })}</span>
                <span className="whitespace-nowrap"><span className="font-semibold text-status-critical-text">{breached}</span>&nbsp;{t('breachedWord')} ·&nbsp;<span className="font-semibold text-champagne-text">{atRisk}</span>&nbsp;{t('atRiskWord')}</span>
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
