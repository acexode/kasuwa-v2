'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { CalendarIcon, CallIcon, CallInIcon, CallMissedIcon, CallOutIcon, Dialog, DownloadIcon, DropdownMenu, KeypadIcon, PlayIcon, Skeleton, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { BodyRow, FilterChip, HeadRow, Initials, Pill, RelayHeader, RelayPage, RelayTabs, SearchBox, StatCards, Surface, relBtn, relChip, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { CallDetail } from './call-detail';
import type { CallRecord } from './types';

type Range = 'today' | 'yesterday' | '7d' | '30d';
type Tab = 'all' | 'missed' | 'voicemail' | 'outbound' | 'recorded';
type Result = 'ANSWERED' | 'MISSED' | 'VOICEMAIL' | 'NO_ANSWER' | 'RINGING';
type OverviewRow = {
  id: string; direction: 'INBOUND' | 'OUTBOUND'; result: Result; startedAt: string | null; number: string | null; contactName: string | null; agentId: string | null; agentName: string | null;
  queue: string | null; carrier: string | null; talkSeconds: number | null; wrapSeconds: number | null; waitSeconds: number | null; outcome: string | null; hasRecording: boolean; qaScore: number | null;
};
type Overview = {
  range: Range; line: { name: string; number: string | null };
  stats: {
    total: number; inbound: number; outbound: number; inboundAnswered: number; answeredPct: number | null; missedToReturn: number; oldestMissedAt: string | null;
    avgTalkSeconds: number | null; avgWrapSeconds?: number | null; avgWaitSeconds: number | null; serviceLevelPct: number | null; serviceLevelSeconds: number;
  };
  tabs: Record<Tab, number>; total: number; queues: string[]; outcomes: string[]; agents: { id: string; name: string }[]; rows: OverviewRow[];
};

const COLS = '64px 32px minmax(0,1.4fr) 112px minmax(0,1fr) 112px 56px 56px minmax(0,1fr) 40px 104px';
const TZ = 'Africa/Lagos';
const RESULT_TONE: Record<Result, PillTone> = { ANSWERED: 'neutral', MISSED: 'critical', VOICEMAIL: 'champagne', NO_ANSWER: 'neutral', RINGING: 'neutral' };
/** Pure: groups a Nigerian number (+2348111007919 becomes +234 811 100 7919); anything else is shown as given. */
export function prettyNumber(n: string | null): string | null {
  const m = /^\+234(\d{3})(\d{3})(\d{3,4})$/.exec(n ?? '');
  return m ? `+234 ${m[1]} ${m[2]} ${m[3]}` : n;
}
export const mss = (s: number | null): string => (s === null ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

/** Pure: "2 h 14 min" / "14 min" from a number of minutes. */
export function ageText(minutes: number, h: string, m: string): string {
  const total = Math.max(0, Math.round(minutes));
  return total >= 60 ? `${Math.floor(total / 60)} ${h} ${total % 60} ${m}` : `${total} ${m}`;
}

function csv(rows: OverviewRow[], head: string[]): string {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [head.map(cell).join(','), ...rows.map((r) => [r.startedAt, r.direction, r.number, r.contactName, r.result, r.agentName, r.queue, r.talkSeconds, r.waitSeconds, r.outcome].map(cell).join(','))].join('\n');
}

/** Call centre · Calls: the period's figures first, then every call with who took it and how it ended. */
export function CallsPage() {
  const t = useTranslations('callCentre.calls');
  const tTabs = useTranslations('callCentre.calls.tabs');
  const locale = useLocale();
  const [range, setRange] = useState<Range>('today');
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [queue, setQueue] = useState('');
  const [agent, setAgent] = useState('');
  const [outcome, setOutcome] = useState('');
  const [duration, setDuration] = useState('');
  const [dial, setDial] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const dialRef = useRef<HTMLInputElement>(null);
  const query = { range, tab, ...(q.trim() ? { q: q.trim() } : {}), ...(queue ? { queue } : {}), ...(agent ? { agent } : {}), ...(outcome ? { outcome } : {}), ...(duration ? { duration } : {}), limit: 50 };
  const data = useQuery({
    queryKey: qk(getTenant(), 'cc', 'calls-overview', query),
    queryFn: async () => (await api.get<{ data: Overview }>('/telephony/calls/overview', { query })).data,
    placeholderData: (prev) => prev,
  });
  const detail = useQuery({
    queryKey: qk(getTenant(), 'cc', 'call', open),
    enabled: !!open,
    queryFn: async () => (await api.get<{ data: CallRecord }>(`/records/call/${open}`)).data,
  });
  const place = useMutation({
    mutationFn: (to: string) => api.post('/telephony/calls/click-to-call', { to }),
    onSuccess: () => { notify.success(t('placed')); setDial(''); void data.refetch(); },
    onError: (e) => notify.error(e),
  });
  const o = data.data;
  const s = o?.stats;
  const hm = new Intl.DateTimeFormat(locale, { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
  const day = (d: Date) => new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  const rangeLabel = (r: Range): string => {
    const now = new Date();
    if (r === 'today') return t('subtitleDay', { when: t('range.today'), date: day(now) });
    if (r === 'yesterday') return t('subtitleDay', { when: t('range.yesterday'), date: day(new Date(now.getTime() - 86_400_000)) });
    const days = r === '7d' ? 6 : 29;
    return t('subtitleSpan', { when: t(`range.${r}`), from: day(new Date(now.getTime() - days * 86_400_000)), to: day(now) });
  };
  const subtitle = [rangeLabel(range), o?.line.number ? t('mainLine', { number: prettyNumber(o.line.number) ?? '' }) : null, queue || t('allQueues')].filter(Boolean).join(' · ');
  const oldestMin = s?.oldestMissedAt ? (Date.now() - new Date(s.oldestMissedAt).getTime()) / 60_000 : null;

  const rangeOptions = (['today', 'yesterday', '7d', '30d'] as const).map((r) => ({ value: r, label: t(`range.${r}`) }));
  const exportCsv = () => {
    if (!o) return;
    const blob = new Blob([csv(o.rows, [t('col.time'), t('direction'), t('col.caller'), t('contact'), t('col.result'), t('col.agent'), t('col.queue'), t('col.talk'), t('col.wait'), t('col.outcome')])], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `calls-${range}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <RelayPage>
      <CallCentreNav current="calls" />
      <RelayHeader
        title={t('title')}
        subtitle={subtitle}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex h-9 w-[280px] items-center gap-2 rounded-[10px] bg-surface px-3 text-md text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)] max-sm:w-full">
              <KeypadIcon size={16} aria-hidden className="flex-none" />
              <input
                ref={dialRef}
                value={dial}
                onChange={(e) => setDial(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && dial.trim().length >= 3) place.mutate(dial.trim()); }}
                placeholder={t('dialPlaceholder')}
                aria-label={t('dialPlaceholder')}
                className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-slate"
              />
            </label>
            <DropdownMenu
              trigger={<button type="button" className={relChip}><CallIcon size={14} aria-hidden />{t('from', { line: o?.line.name ?? t('mainLineName') })}</button>}
              items={[{ label: o?.line.number ? `${o.line.name} · ${o.line.number}` : (o?.line.name ?? t('mainLineName')), onSelect: () => undefined }]}
            />
            <button type="button" className={relPrimary} disabled={place.isPending} onClick={() => (dial.trim().length >= 3 ? place.mutate(dial.trim()) : dialRef.current?.focus())}><CallIcon size={16} aria-hidden />{t('call')}</button>
          </div>
        )}
      />
      <StatCards
        items={[
          { key: 'calls', label: t('stat.calls'), value: s ? s.total : '—', sub: s ? t('stat.callsSub', { inbound: s.inbound, outbound: s.outbound }) : '' },
          { key: 'answered', label: t('stat.answered'), value: s?.answeredPct == null ? '—' : `${s.answeredPct}%`, sub: s ? t('stat.answeredSub', { answered: s.inboundAnswered, total: s.inbound }) : '' },
          {
            key: 'missed', label: t('stat.missed'), value: s ? s.missedToReturn : '—', attention: !!s?.missedToReturn,
            sub: oldestMin === null ? t('stat.missedNone') : t('stat.missedSub', { age: ageText(oldestMin, t('h'), t('min')) }),
          },
          {
            key: 'handle', label: t('stat.handle'), value: mss(s?.avgTalkSeconds == null ? null : s.avgTalkSeconds + (s.avgWrapSeconds ?? 0)),
            sub: s?.avgTalkSeconds == null ? t('stat.noCalls') : s.avgWrapSeconds == null ? t('stat.handleSub', { talk: mss(s.avgTalkSeconds) }) : t('stat.handleWrapSub', { talk: mss(s.avgTalkSeconds), wrap: mss(s.avgWrapSeconds) }),
          },
          { key: 'wait', label: t('stat.wait'), value: mss(s?.avgWaitSeconds ?? null), sub: s?.serviceLevelPct == null ? t('stat.noCalls') : t('stat.waitSub', { pct: s.serviceLevelPct, seconds: s.serviceLevelSeconds }) },
        ]}
      />
      <RelayTabs
        label={t('tabsLabel')}
        value={tab}
        onChange={(k) => setTab(k as Tab)}
        tabs={(['all', 'missed', 'voicemail', 'outbound', 'recorded'] as const).map((k) => ({ key: k, label: tTabs(k), count: o?.tabs[k] ?? 0 }))}
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={t('search')} className="w-[260px]" />
        <FilterChip label={t('range.label')} value={range} options={rangeOptions} onChange={(v) => setRange((v || 'today') as Range)} prefix={false} icon={<CalendarIcon size={14} aria-hidden />} />
        <FilterChip label={t('filter.queue')} value={queue} options={(o?.queues ?? []).map((v) => ({ value: v, label: v }))} onChange={setQueue} anyLabel={t('filter.anyQueue')} />
        <FilterChip label={t('filter.agent')} value={agent} options={(o?.agents ?? []).map((a) => ({ value: a.id, label: a.name }))} onChange={setAgent} anyLabel={t('filter.anyAgent')} />
        <FilterChip label={t('filter.outcome')} value={outcome} options={(o?.outcomes ?? []).map((v) => ({ value: v, label: v }))} onChange={setOutcome} anyLabel={t('filter.anyOutcome')} />
        <FilterChip label={t('filter.duration')} value={duration} options={(['short', 'medium', 'long'] as const).map((d) => ({ value: d, label: t(`duration.${d}`) }))} onChange={setDuration} anyLabel={t('filter.anyDuration')} />
        <span className="flex-1" />
        <button type="button" className={cn(relBtn, 'h-8')} onClick={exportCsv} disabled={!o?.rows.length}><DownloadIcon size={16} aria-hidden />{t('export')}</button>
      </div>
      <Surface>
        <div role="table" aria-label={t('title')} className="max-lg:overflow-x-auto">
          <div className="max-lg:min-w-[1000px]">
            <HeadRow cols={COLS}>
              <span>{t('col.time')}</span><span /><span>{t('col.caller')}</span><span>{t('col.result')}</span><span>{t('col.agent')}</span><span>{t('col.queue')}</span>
              <span className="text-right">{t('col.talk')}</span><span className="text-right">{t('col.wait')}</span><span>{t('col.outcome')}</span><span /><span />
            </HeadRow>
            {data.isLoading && <div className="p-4"><Skeleton className="h-40" /></div>}
            {o?.rows.map((r) => {
              const missed = r.result === 'MISSED';
              const canCallBack = (missed || r.result === 'VOICEMAIL' || r.result === 'NO_ANSWER') && r.direction === 'INBOUND';
              return (
                <BodyRow key={r.id} cols={COLS} min={55} className="cursor-pointer hover:bg-surface-sunken" onClick={() => setOpen(r.id)}>
                  <span className="text-[13px] text-slate-strong tabular-nums">{r.startedAt ? hm.format(new Date(r.startedAt)) : '—'}</span>
                  <span title={t(r.direction === 'INBOUND' ? 'inbound' : 'outbound')} className={missed ? 'text-status-critical-text' : 'text-slate-strong'}>
                    {missed ? <CallMissedIcon size={16} aria-hidden /> : r.direction === 'INBOUND' ? <CallInIcon size={16} aria-hidden /> : <CallOutIcon size={16} aria-hidden />}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold">{r.contactName ?? prettyNumber(r.number) ?? t('unknown')}</span>
                    <span className="truncate text-[12px] text-slate">{r.contactName ? [prettyNumber(r.number), r.carrier].filter(Boolean).join(' · ') : r.carrier ? `${r.carrier} · ${t('notContact').toLocaleLowerCase(locale)}` : t('notContact')}</span>
                  </span>
                  <Pill tone={RESULT_TONE[r.result]}>{t(`result.${r.result}`)}</Pill>
                  <span className="flex min-w-0 items-center gap-2">{r.agentName ? (<><Initials name={r.agentName} /><span className="truncate">{r.agentName}</span></>) : <span className="text-slate">—</span>}</span>
                  <span className="truncate text-slate-strong">{r.queue ?? '—'}</span>
                  <span className="text-right tabular-nums">{r.talkSeconds ? mss(r.talkSeconds) : '—'}</span>
                  <span className="text-right tabular-nums">{r.waitSeconds != null && r.waitSeconds > 0 ? mss(r.waitSeconds) : '—'}</span>
                  <span className="truncate text-slate-strong">{r.outcome ?? '—'}</span>
                  {r.hasRecording ? (
                    <button type="button" aria-label={t('play')} onClick={(e) => { e.stopPropagation(); setOpen(r.id); }} className="flex size-8 items-center justify-center rounded-full border-0 bg-transparent text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><PlayIcon size={12} aria-hidden /></button>
                  ) : <span />}
                  <span className="flex justify-end">
                    {canCallBack && r.number ? <button type="button" className={relRowBtn} onClick={(e) => { e.stopPropagation(); place.mutate(r.number!); }}>{t('callBack')}</button>
                      : r.qaScore !== null ? <span className="text-[13px] font-semibold tabular-nums">{t('qa', { score: r.qaScore })}</span> : null}
                  </span>
                </BodyRow>
              );
            })}
            {o && !o.rows.length && <p className="m-0 px-4 py-10 text-center text-md text-slate">{t('empty')}</p>}
            {o && (
              <div className="flex h-12 items-center px-4 text-[13px] text-slate-strong tabular-nums">
                {o.rows.length ? t('showing', { from: 1, to: o.rows.length, total: o.total }) : ''}
                <span className="flex-1" />
                {t('footerNote')}
              </div>
            )}
          </div>
        </div>
      </Surface>
      <Dialog open={!!open} onOpenChange={(v) => !v && setOpen(null)} title={t('detail')} size="lg">
        {detail.data && <CallDetail call={detail.data} onChanged={() => void data.refetch()} />}
      </Dialog>
    </RelayPage>
  );
}
