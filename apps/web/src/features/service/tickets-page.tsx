'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  Button, CallIcon, Checkbox, CheckIcon, ChevronDownIcon, ClockIcon, ConversationsIcon, DropdownMenu, EmailIcon, EmptyState, Field, GroupIcon, Input, PlusIcon, Select, Sheet, Skeleton, SmsIcon,
  SortIcon, TableIcon, Textarea, UssdIcon, WebchatIcon, cn, type IconComponent,
} from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTitles } from '@/features/fields';
import { BodyRow, Crumbs, FilterChip, HeadRow, Pill, RelayHeader, RelayPage, RelayTabs, SearchBox, Surface, monoCls, relChip, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { countdown, TICKET_PRIORITIES, useServiceAction, useServiceQuery, type Ticket } from './hooks';
import { initials, priorityLevel } from './ui';

type FilterKey = 'open' | 'mine' | 'unassigned' | 'soon' | 'awaiting' | 'breached' | 'solved' | 'solvedToday' | 'all';
const SOON_MS = 2 * 3600_000;

/** Filter DSL for each tab. Kept next to the page so the tab list and the query cannot drift apart. */
export function filterFor(key: FilterKey, memberId: string | null, now = Date.now()): Record<string, unknown> {
  const open = { status: { in: ['new', 'open', 'pending', 'on_hold'] } };
  switch (key) {
    case 'open': return open;
    case 'mine': return { and: [open, { assigneeId: { eq: memberId ?? '00000000-0000-0000-0000-000000000000' } }] };
    case 'unassigned': return { and: [open, { assigneeId: { isEmpty: true } }] };
    case 'soon': return { and: [open, { resolutionDueAt: { lte: new Date(now + SOON_MS).toISOString() } }] };
    case 'awaiting': return { status: { eq: 'pending' } };
    case 'breached': return { and: [open, { slaBreached: { eq: true } }] };
    case 'solved': return { status: { in: ['solved', 'closed'] } };
    case 'solvedToday': {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return { and: [{ status: { in: ['solved', 'closed'] } }, { solvedAt: { gte: d.toISOString() } }] };
    }
    default: return {};
  }
}

const TABS: FilterKey[] = ['mine', 'unassigned', 'soon', 'awaiting', 'solvedToday'];
const CH: Record<string, { Icon: IconComponent; key: string }> = {
  whatsapp: { Icon: ConversationsIcon, key: 'whatsapp' }, sms: { Icon: SmsIcon, key: 'sms' }, email: { Icon: EmailIcon, key: 'email' }, web: { Icon: WebchatIcon, key: 'web' },
  webchat: { Icon: WebchatIcon, key: 'web' }, ussd: { Icon: UssdIcon, key: 'ussd' }, voice: { Icon: CallIcon, key: 'voice' }, phone: { Icon: CallIcon, key: 'voice' },
};
const WEB = { Icon: WebchatIcon, key: 'web' };
type ColKey = 'requester' | 'queue' | 'assignee' | 'sla' | 'status' | 'ch' | 'updated';
const COL_W: Record<ColKey, string> = { requester: 'minmax(0,1.1fr)', queue: '128px', assignee: '148px', sla: '148px', status: '148px', ch: '48px', updated: '80px' };
const ALL_COLS: ColKey[] = ['requester', 'queue', 'assignee', 'sla', 'status', 'ch', 'updated'];
type SortKey = 'sla' | 'updated' | 'priority' | 'number';
type GroupKey = 'none' | 'status' | 'priority' | 'queue' | 'assignee';

/** "2m ago", "3h ago", "4d ago". */
export function ago(iso: string, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}
const TICKET_CODE = (n: number) => `TK-${n}`;

/** SLA state of the resolution milestone: label and tone. "risk" means under two hours left (the pill turns champagne). */
export function slaCell(tk: Ticket, now: number): { label: string; tone: 'ok' | 'risk' | 'breached' } | null {
  if (['solved', 'closed'].includes(tk.status) || !tk.resolutionDueAt) return null;
  const c = countdown(tk.resolutionDueAt, now);
  if (!c) return null;
  if (tk.slaBreached || c.overdue) return { label: c.label, tone: 'breached' };
  return { label: c.label, tone: new Date(tk.resolutionDueAt).getTime() - now <= SOON_MS ? 'risk' : 'ok' };
}

type Health = { queues: { queueId: string; name: string; waiting: number; atRisk: number; breached: number }[]; oldestBreachMinutes: number | null; medianFirstReplyMinutesToday: number | null };
const minutesText = (m: number) => (m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

function PriorityMark({ priority, label, text }: { priority: string; label: string; text: string }) {
  const level = priorityLevel(priority);
  return (
    <span title={label} className="inline-flex items-center gap-2">
      <span aria-hidden className="inline-flex h-3.5 items-end gap-0.5">
        {[4, 7, 10, 13].map((h, i) => <span key={h} style={{ height: h }} className={cn('w-[3px] rounded-[1px]', i < level ? (priority === 'urgent' ? 'bg-status-critical-text' : 'bg-ink') : 'bg-ring-control')} />)}
      </span>
      <span className="text-[13px] text-slate-strong">{text}</span>
    </span>
  );
}

const Avatar = ({ name }: { name: string }) => (
  <span aria-hidden className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{initials(name)}</span>
);

function NewTicketSheet({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const t = useTranslations('service');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [priority, setPriority] = useState('normal');
  const create = useServiceAction(
    () => api.post<{ data: Ticket }>('/tickets', { subject, description: description || undefined, requesterEmail: email || undefined, priority }),
    { success: t('create.created'), onDone: (r) => { setSubject(''); setDescription(''); setEmail(''); onOpenChange(false); onCreated(r.data.id); } },
  );
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('create.title')}
      subtitle={t('tix.newSubtitle')}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={relRowBtn} onClick={() => onOpenChange(false)}>{t('tix.cancel')}</button>
          <Button variant="primary" disabled={!subject.trim() || create.isPending} onClick={() => create.mutate(undefined)}>{t('create.submit')}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('create.subject')}>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
        <Field label={t('create.requesterEmail')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label={t('create.priority')}>{(id) => <Select id={id} value={priority} onValueChange={setPriority} options={TICKET_PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))} />}</Field>
        <Field label={t('create.description')}>{(id) => <Textarea id={id} rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      </div>
    </Sheet>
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
  const [queueF, setQueueF] = useState('');
  const [prioF, setPrioF] = useState('');
  const [chF, setChF] = useState('');
  const [slaF, setSlaF] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const now = Date.now();
  const stamp = now - (now % 60_000);
  const query = (k: FilterKey) => `/records/ticket?filter=${encodeURIComponent(JSON.stringify(filterFor(k, memberId, stamp)))}&sort=resolutionDueAt:asc&limit=100`;
  const lists = {
    mine: useServiceQuery<Ticket[]>(query('mine'), 'mine'), unassigned: useServiceQuery<Ticket[]>(query('unassigned'), 'unassigned'), soon: useServiceQuery<Ticket[]>(query('soon'), 'soon'),
    awaiting: useServiceQuery<Ticket[]>(query('awaiting'), 'awaiting'), solvedToday: useServiceQuery<Ticket[]>(query('solvedToday'), 'solvedToday'),
  } as const;
  const open = useServiceQuery<Ticket[]>(query('open'), 'open');
  const health = useServiceQuery<Health>('/service/queue-health', 'health');
  const active = lists[tab as keyof typeof lists] ?? lists.mine;

  // "C" opens the new-ticket panel unless a field has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey || el?.closest('input,textarea,select,[contenteditable],[role="dialog"]')) return;
      e.preventDefault();
      setCreating(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rows = useMemo(() => {
    const needle = q.toLowerCase();
    const filtered = (active.data ?? []).filter((x) => (!needle || x.subject.toLowerCase().includes(needle) || TICKET_CODE(x.number).toLowerCase().includes(needle))
      && (!queueF || x.queueId === queueF) && (!prioF || x.priority === prioF) && (!chF || (CH[x.channel?.toLowerCase()] ?? WEB).key === chF)
      && (!slaF || slaCell(x, stamp)?.tone === ({ onTrack: 'ok', atRisk: 'risk', breached: 'breached' } as const)[slaF as 'onTrack']));
    const due = (x: Ticket) => (x.resolutionDueAt ? new Date(x.resolutionDueAt).getTime() : Number.MAX_SAFE_INTEGER);
    const by: Record<SortKey, (a: Ticket, b: Ticket) => number> = {
      sla: (a, b) => due(a) - due(b), updated: (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      priority: (a, b) => priorityLevel(b.priority) - priorityLevel(a.priority), number: (a, b) => b.number - a.number,
    };
    return [...filtered].sort(by[sort]);
  }, [active.data, q, sort, queueF, prioF, chF, slaF, stamp]);

  const contacts = useTitles({ kind: 'record', object: 'person' }, [...new Set(rows.map((r) => r.contactId).filter((x): x is string => !!x))]);
  const members = useTitles({ kind: 'member' }, [...new Set(rows.map((r) => r.assigneeId).filter((x): x is string => !!x))]);
  const queueName = useMemo(() => new Map((health.data?.queues ?? []).map((x) => [x.queueId, x.name])), [health.data]);
  const breached = rows.filter((r) => slaCell(r, stamp)?.tone === 'breached').length;

  // The assignee column is dropped from "My open", where it is always you.
  const hideAssignee = tab === 'mine';
  const cols = ALL_COLS.filter((c) => !hidden.has(c) && !(c === 'assignee' && hideAssignee));
  const grid = `40px 104px minmax(0,2fr) ${cols.map((c) => COL_W[c]).join(' ')}`;
  const toggleCol = (c: ColKey) => setHidden((h) => { const n = new Set(h); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const statusText = (s: string) => t(s === 'pending' ? 'tix.status.pending' : `status.${s}`);
  const groupLabel = (tk: Ticket): string => {
    if (group === 'status') return statusText(tk.status);
    if (group === 'priority') return t(`priority.${tk.priority}`);
    if (group === 'queue') return (tk.queueId && queueName.get(tk.queueId)) || t('none');
    if (group === 'assignee') return (tk.assigneeId && members.get(tk.assigneeId)) || t('unassigned');
    return '';
  };
  const groups = useMemo(() => {
    if (group === 'none') return [['', rows] as [string, Ticket[]]];
    const m = new Map<string, Ticket[]>();
    for (const r of rows) { const k = groupLabel(r); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- groupLabel closes over the same inputs listed here
  }, [rows, group, queueName, members]);

  const tick = <CheckIcon size={14} aria-hidden />;
  const blank = <span className="size-3.5" />;
  const slaTone = (tone: 'ok' | 'risk' | 'breached'): PillTone => (tone === 'breached' ? 'critical' : tone === 'risk' ? 'champagne' : 'neutral');
  const statusTone = (s: string): PillTone => (s === 'pending' ? 'champagne' : s === 'solved' || s === 'closed' ? 'jade' : 'neutral');
  const filtered = !!(q || queueF || prioF || chF || slaF);
  const footerRight = [
    health.data?.oldestBreachMinutes != null ? t('tix.oldestBreach', { time: minutesText(health.data.oldestBreachMinutes) }) : null,
    health.data?.medianFirstReplyMinutesToday ? t('tix.medianReply', { minutes: health.data.medianFirstReplyMinutesToday }) : null,
  ].filter(Boolean).join(' · ');

  return (
    <RelayPage>
      <Crumbs items={[t('service'), t('title')]} />
      <RelayHeader
        title={t('title')}
        count={open.data ? t('openCount', { count: open.data.length }) : undefined}
        actions={
          <>
            <DropdownMenu
              trigger={<button type="button" className={relChip}><SortIcon size={14} strokeWidth={2} aria-hidden />{t('tix.sortChip', { by: t(`tix.sortBy.${sort}`) })}<ChevronDownIcon size={12} aria-hidden /></button>}
              items={(['sla', 'updated', 'priority', 'number'] as SortKey[]).map((k) => ({ label: t(`tix.sortBy.${k}`), icon: sort === k ? tick : blank, onSelect: () => setSort(k) }))}
            />
            <DropdownMenu
              trigger={<button type="button" className={relChip}><GroupIcon size={14} strokeWidth={2} aria-hidden />{t('tix.groupChip', { by: t(`groupBy.${group}`).toLowerCase() })}<ChevronDownIcon size={12} aria-hidden /></button>}
              items={(['none', 'status', 'priority', 'queue', 'assignee'] as GroupKey[]).map((k) => ({ label: t(`groupBy.${k}`), icon: group === k ? tick : blank, onSelect: () => setGroup(k) }))}
            />
            <DropdownMenu
              trigger={<button type="button" className={relRowBtn}><TableIcon size={16} strokeWidth={2} aria-hidden />{t('fields')}</button>}
              items={ALL_COLS.filter((c) => !(c === 'assignee' && hideAssignee)).map((c) => ({ label: t(`tix.col.${c}`), icon: hidden.has(c) ? blank : tick, onSelect: () => toggleCol(c) }))}
            />
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}>
              <PlusIcon size={16} strokeWidth={2} aria-hidden />{t('new')}<span className="font-mono text-[12px] font-normal opacity-[0.72]">C</span>
            </button>
          </>
        }
      />
      <RelayTabs
        label={t('savedViews')}
        value={tab}
        onChange={(v) => { setTab(v as FilterKey); setPicked(new Set()); }}
        tabs={TABS.map((k) => ({ key: k, label: k === 'solvedToday' ? t('tix.solvedToday') : t(`filters.${k}`), count: lists[k as keyof typeof lists].data?.length }))}
      />
      {(health.data?.queues.length ?? 0) > 0 && (
        <div aria-label={t('queueHealth')} className="flex gap-3 max-lg:flex-wrap">
          {health.data!.queues.map((h) => (
            <button
              key={h.queueId}
              type="button"
              onClick={() => setQueueF((cur) => (cur === h.queueId ? '' : h.queueId))}
              aria-pressed={queueF === h.queueId}
              className={cn(
                'flex min-w-0 flex-1 flex-col gap-2 rounded-card bg-surface px-4 py-3 text-left text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus max-lg:min-w-[calc(50%-6px)]',
                queueF === h.queueId ? 'shadow-[0_0_0_2px_var(--k-jade)]' : h.breached > 0 ? 'shadow-[0_0_0_1px_var(--k-ring),inset_2px_0_0_var(--k-status-critical)]' : 'shadow-[0_0_0_1px_var(--k-ring)]',
              )}
            >
              <span className="flex justify-between text-[14px] font-semibold"><span className="truncate">{h.name}</span><span className="text-[12px] font-medium text-slate">{t('tix.health.live')}</span></span>
              <span className="flex gap-4 text-[13px] text-slate-strong tabular-nums">
                <span><span className="text-[16px] font-semibold text-ink">{h.waiting}</span> {t('tix.health.waiting')}</span>
                <span><span className="text-[16px] font-semibold text-ink">{h.atRisk}</span> {t('tix.health.atRisk')}</span>
                <span><span className={cn('text-[16px] font-semibold', h.breached > 0 ? 'text-status-critical-text' : 'text-ink')}>{h.breached}</span> {t('tix.health.breached')}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={t('searchInView')} hint="/" />
        <FilterChip label={t('tix.chip.queue')} anyLabel={t('tix.chip.any')} value={queueF} onChange={setQueueF} options={(health.data?.queues ?? []).map((x) => ({ value: x.queueId, label: x.name }))} />
        <FilterChip label={t('tix.chip.priority')} anyLabel={t('tix.chip.any')} value={prioF} onChange={setPrioF} options={TICKET_PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))} />
        <FilterChip label={t('tix.chip.channel')} anyLabel={t('tix.chip.any')} value={chF} onChange={setChF} options={['whatsapp', 'email', 'voice', 'web', 'ussd', 'sms'].map((k) => ({ value: k, label: t(`tix.ch.${k}`) }))} />
        <FilterChip label={t('tix.chip.sla')} anyLabel={t('tix.chip.any')} value={slaF} onChange={setSlaF} options={['breached', 'atRisk', 'onTrack'].map((k) => ({ value: k, label: t(`tix.slaOpt.${k}`) }))} />
        <span className="flex-1" />
        <span className="text-[13px] text-slate tabular-nums">
          {picked.size > 0 ? t('tix.selected', { count: picked.size }) : (
            <>
              {tab === 'mine' && <>{t('tix.assigned')} · </>}{t('ticketCount', { count: rows.length })} · <span className="font-semibold text-status-critical-text">{breached} {t('tix.health.breached')}</span>
            </>
          )}
        </span>
      </div>
      {active.isLoading ? <Skeleton className="h-64 w-full" /> : rows.length === 0 ? (
        <Surface className="p-6">
          <EmptyState title={filtered ? t('tix.noMatch') : t('empty')} action={filtered ? <button type="button" className={relRowBtn} onClick={() => { setQ(''); setQueueF(''); setPrioF(''); setChF(''); setSlaF(''); }}>{t('tix.clear')}</button> : undefined} />
        </Surface>
      ) : (
        <Surface>
          <div role="grid" aria-label={t('title')} className="overflow-x-auto">
            <div className="min-w-[1000px]">
              <HeadRow cols={grid}>
                <span />
                <span role="columnheader">{t('tix.col.priority')}</span>
                <span role="columnheader">{t('tix.col.ticket')}</span>
                {cols.map((c) => <span key={c} role="columnheader">{t(`tix.col.${c}`)}</span>)}
              </HeadRow>
              {groups.map(([label, items]) => (
                <div key={label} className="contents">
                  {group !== 'none' && <div className="flex h-8 items-center gap-2 border-b border-divider bg-surface-sunken px-4 text-[12.5px] font-semibold">{label}<span className="font-normal tabular-nums text-slate">{items.length}</span></div>}
                  {items.map((tk) => {
                    const sla = slaCell(tk, stamp);
                    const ch = CH[tk.channel?.toLowerCase()] ?? WEB;
                    const chName = t(`tix.ch.${ch.key}`);
                    const person = tk.contactId ? contacts.get(tk.contactId) : undefined;
                    const owner = tk.assigneeId ? members.get(tk.assigneeId) : undefined;
                    return (
                      <BodyRow key={tk.id} cols={grid} min={52}>
                        <span className="flex"><Checkbox look="table" aria-label={t('tix.selectRow', { name: tk.subject })} checked={picked.has(tk.id)} onCheckedChange={(c) => setPicked((cur) => { const n = new Set(cur); if (c === true) n.add(tk.id); else n.delete(tk.id); return n; })} /></span>
                        <PriorityMark priority={tk.priority} label={t('priorityLabel', { priority: t(`priority.${tk.priority}`) })} text={t(`priority.${tk.priority}`)} />
                        <span className="flex min-w-0 flex-col">
                          <Link href={`/${tenant}/service/${tk.id}`} className="truncate font-semibold text-ink no-underline hover:underline">
                            <span className={cn(monoCls, 'mr-2 font-normal text-slate')}>{TICKET_CODE(tk.number)}</span>{tk.subject}
                          </Link>
                        </span>
                        {cols.map((c) => {
                          switch (c) {
                            case 'requester': return <span key={c} className="flex min-w-0 items-center gap-2">{person && <><Avatar name={person} /><span className="truncate">{person}</span></>}</span>;
                            case 'queue': return <span key={c} className="truncate text-slate-strong">{tk.queueId ? queueName.get(tk.queueId) : ''}</span>;
                            case 'assignee': return <span key={c} className="flex min-w-0 items-center gap-2">{owner && <><Avatar name={owner} /><span className="truncate">{owner}</span></>}</span>;
                            case 'sla': return (
                              <span key={c} role="timer">
                                {sla && <Pill tone={slaTone(sla.tone)}><ClockIcon size={12} strokeWidth={2.2} aria-hidden />{sla.tone === 'breached' ? t('breachedFor', { time: sla.label }) : t('left', { time: sla.label })}</Pill>}
                              </span>
                            );
                            case 'status': return <span key={c}><Pill tone={statusTone(tk.status)}>{statusText(tk.status)}</Pill></span>;
                            case 'ch': return <span key={c} title={chName} aria-label={chName} className="inline-flex text-slate-strong"><ch.Icon size={16} strokeWidth={1.9} aria-hidden /></span>;
                            default: return <span key={c} className="text-[13px] whitespace-nowrap text-slate tabular-nums">{ago(tk.updatedAt, stamp)}</span>;
                          }
                        })}
                      </BodyRow>
                    );
                  })}
                </div>
              ))}
              <div className="flex h-12 items-center gap-4 px-4 text-[13px] text-slate-strong tabular-nums">
                <span><span className="font-semibold text-ink">{rows.length}</span> {t('tix.ticketsWord', { count: rows.length })}</span>
                <span className="flex-1" />
                <span>{footerRight}</span>
              </div>
            </div>
          </div>
        </Surface>
      )}
      <NewTicketSheet open={creating} onOpenChange={setCreating} onCreated={(id) => router.push(`/${tenant}/service/${id}`)} />
    </RelayPage>
  );
}
