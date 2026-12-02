'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ChevronDownIcon, DropdownMenu, EmptyState, OpenFullPageIcon, QueuesIcon, Sheet, Skeleton, cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { Disc, clock, firstName, useNow } from '@/features/callcentre/cc-ui';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { BodyRow, HeadRow, Pill, RelayHeader, RelayPage, SideCard, Surface, relBtn, relChip, type PillTone } from '@/features/relay/relay-ui';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { TvBoardsSheet, type Board } from './tv-boards-sheet';

type FloorState = 'AVAILABLE' | 'ON_CALL' | 'WRAP_UP' | 'BREAK' | 'OFFLINE';
export type LiveQueue = { id: string; name: string; waiting: number; oldestSeconds: number; free: number; onCall: number; wrap: number; serviceLevelPct: number | null; slTargetPct: number; spark: (number | null)[] };
export type FloorAgent = { memberId: string; name: string; state: FloorState; sinceSeconds: number; queue: string | null; callsToday: number; ahtSeconds: number | null; contact: string | null };
export type Attention = {
  kind: 'queue_under_target' | 'break_over' | 'long_call'; severity: 'critical' | 'warning'; data: Record<string, string | number | null>;
  action: { kind: 'move_agents'; count: number } | { kind: 'message'; memberId: string } | { kind: 'listen_in' } | null;
};
export type Live = {
  at: string; updateEverySeconds: number; queueOptions: { id: string; name: string }[];
  waiting: { count: number; oldestSeconds: number; oldestQueue: string | null };
  serviceLevel: { pct: number | null; targetPct: number; targetSeconds: number };
  answered: { answered: number; offered: number };
  abandoned: { pct: number | null; count: number; targetPct: number };
  avgHandle: { seconds: number | null; lastWeekSeconds: number | null };
  queues: LiveQueue[]; agents: { signedIn: number; rostered: number; byState: Record<FloorState, number> }; floor: FloorAgent[]; attention: Attention[];
};

/** Break and call timers go amber past this many seconds on a call, and red when a break runs over. */
const LONG_CALL_WARN = 15 * 60;
const BREAK_ALLOWED = 15 * 60;
const STATE_ORDER: FloorState[] = ['AVAILABLE', 'ON_CALL', 'WRAP_UP', 'BREAK', 'OFFLINE'];
const STATE_BAR: Record<FloorState, string> = { AVAILABLE: 'bg-status-available', ON_CALL: 'bg-status-oncall', WRAP_UP: 'bg-slate', BREAK: 'bg-champagne', OFFLINE: 'bg-ring-control' };
const STATE_PILL: Record<FloorState, PillTone | 'available'> = { AVAILABLE: 'available', ON_CALL: 'jade', WRAP_UP: 'neutral', BREAK: 'neutral', OFFLINE: 'neutral' };
const COLS = 'minmax(0,1fr) 72px 72px 232px 80px 104px';

type Tone = 'ok' | 'warn' | 'crit';
/** Pure: how serious a queue's service level is against its target. */
export function slTone(sl: number | null, target: number): Tone {
  if (sl === null || sl >= target) return 'ok';
  return sl >= target - 10 ? 'warn' : 'crit';
}
/** Pure: the oldest waiting caller's age as a tone (a minute is amber, three minutes red). */
export function waitTone(seconds: number): Tone {
  return seconds >= 180 ? 'crit' : seconds >= 60 ? 'warn' : 'ok';
}
const TEXT: Record<Tone, string> = { ok: 'text-ink', warn: 'text-champagne-text', crit: 'text-status-critical-text' };
const EDGE: Record<Tone, string> = { ok: '', warn: 'shadow-[inset_2px_0_0_var(--k-champagne)]', crit: 'shadow-[inset_2px_0_0_var(--k-status-critical)]' };

/** The polyline of a queue's service level over the last 3 hours, scaled to its own range like the design's. */
export function Spark({ points, tone, label }: { points: (number | null)[]; tone: Tone; label: string }) {
  const known = points.map((p, i) => ({ p, i })).filter((x): x is { p: number; i: number } => x.p !== null);
  if (known.length < 2) return <span className="text-[13px] text-slate">—</span>;
  const lo = Math.min(...known.map((k) => k.p));
  const hi = Math.max(...known.map((k) => k.p));
  const xy = known.map(({ p, i }) => [2 + (i * 88) / (points.length - 1), hi === lo ? 12 : 4 + (1 - (p - lo) / (hi - lo)) * 16] as const);
  const last = xy[xy.length - 1]!;
  const stroke = tone === 'crit' ? 'var(--k-status-critical-text)' : 'var(--k-chart-1)';
  return (
    <svg width="96" height="24" viewBox="0 0 96 24" role="img" aria-label={label}>
      <polyline points={xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0].toFixed(1)} cy={last[1].toFixed(1)} r="3.5" fill={stroke} stroke="var(--k-surface)" strokeWidth="2" />
    </svg>
  );
}

function Kpi({ label, value, sub, dark, edge, subClass }: { label: string; value: ReactNode; sub: ReactNode; dark?: boolean; edge?: boolean; subClass?: string }) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-1 rounded-card px-5 py-4 max-lg:min-w-[calc(50%-8px)]',
        dark ? 'bg-rail text-white' : cn('bg-surface text-ink', edge ? 'shadow-[0_0_0_1px_var(--k-ring),inset_2px_0_0_var(--k-champagne)]' : 'shadow-[0_0_0_1px_var(--k-ring)]'),
      )}
    >
      <span className={cn('text-[12px] font-medium tracking-[0.06em] uppercase', dark ? 'text-rail-text' : 'text-slate')}>{label}</span>
      <span className="text-[32px] leading-[1.15] font-semibold tracking-[-0.02em] tabular-nums">{value}</span>
      <span className={cn('text-[13px] tabular-nums', dark ? 'text-rail-text' : 'text-slate', subClass)}>{sub}</span>
    </div>
  );
}

function FloorCard({ a, queueLabel }: { a: FloorAgent; queueLabel: (a: FloorAgent) => string }) {
  const t = useTranslations('callCentre.wallboard');
  const timeTone = a.state === 'BREAK' && a.sinceSeconds > BREAK_ALLOWED ? 'text-status-critical-text' : a.state === 'ON_CALL' && a.sinceSeconds > LONG_CALL_WARN ? 'text-champagne-text' : 'text-ink';
  const kind = STATE_PILL[a.state];
  return (
    <div className="flex flex-col gap-2 rounded-[12px] bg-surface p-3 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center gap-2">
        <Disc name={a.name} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{a.name}</span>
      </div>
      <div className="flex items-center justify-between">
        {kind === 'available' ? (
          <span className="inline-flex h-6 flex-none items-center rounded-full bg-status-available-tint px-2 text-[12px] font-semibold whitespace-nowrap text-status-available-text">{t(`agents.state.${a.state}`)}</span>
        ) : (
          <Pill tone={kind}>{t(`agents.state.${a.state}`)}</Pill>
        )}
        <span className={cn('font-mono text-[13px] font-semibold', timeTone)}>{clock(a.sinceSeconds)}</span>
      </div>
      <span className="text-[12px] text-slate tabular-nums">{queueLabel(a)}</span>
    </div>
  );
}

export function WallboardLivePage() {
  const t = useTranslations('callCentre.wallboard');
  const locale = useLocale();
  const tenant = getTenant();
  const router = useRouter();
  const qc = useQueryClient();
  const [queue, setQueue] = useState('');
  const [manage, setManage] = useState(false);
  const live = useGet<Live>(`/wallboards/live${queue ? `?queue=${queue}` : ''}`, { refetchInterval: 5000 });
  const boards = useGet<Board[]>('/wallboards');
  const consoleLink = useGet<{ configured: boolean; url: string | null }>('/telephony/console');
  const now = useNow(1000);
  const l = live.data;
  const fmtLocale = locale === 'en' ? 'en-GB' : locale;
  const num = (n: number) => userNumberFormat(fmtLocale).format(n);
  const date = userDateTimeFormat(fmtLocale, { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  const weekday = userDateTimeFormat(fmtLocale, { weekday: 'long' }).format(now);
  const time = userDateTimeFormat(fmtLocale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now);
  const scope = queue ? (l?.queueOptions.find((q) => q.id === queue)?.name ?? t('scopeAll')) : t('scopeAll');
  const nudge = useAct((v: { memberId: string; name: string }) => post('/wallboards/live/nudge', { memberId: v.memberId, kind: 'break_over' }), { success: undefined });
  const age = (s: number) => clock(s);

  const openTv = (id: string) => router.push(`/tv/${tenant}/wallboard/${id}`);
  const createFirst = async () => {
    try {
      const b = await post<Board>('/wallboards', { name: t('manage.title') });
      void qc.invalidateQueries({ queryKey: qk(tenant, 'cc') });
      openTv(b.id);
    } catch (e) {
      notify.error(e);
    }
  };

  const handleSub = (() => {
    const h = l?.avgHandle;
    if (!h || h.seconds === null || h.lastWeekSeconds === null) return { text: t('kpi.handleNone'), worse: false };
    const d = h.seconds - h.lastWeekSeconds;
    if (d === 0) return { text: t('kpi.handleSame', { day: weekday }), worse: false };
    return { text: t(d > 0 ? 'kpi.handleUp' : 'kpi.handleDown', { delta: clock(Math.abs(d)), day: weekday }), worse: d > 0 };
  })();

  const queueLabel = (a: FloorAgent) => (a.queue ? t('floor.calls', { queue: a.queue, n: a.callsToday, aht: clock(a.ahtSeconds) }) : t('floor.callsNoQueue', { n: a.callsToday, aht: clock(a.ahtSeconds) }));
  const floor = (l?.floor ?? []).filter((a) => a.state !== 'OFFLINE');
  const slBelow = l?.serviceLevel.pct != null && l.serviceLevel.pct < l.serviceLevel.targetPct;
  const abandonedAbove = l?.abandoned.pct != null && l.abandoned.pct > l.abandoned.targetPct;

  const tvTrigger = (
    <button type="button" className={relBtn}>
      <OpenFullPageIcon size={16} strokeWidth={2} aria-hidden />
      {t('openTv')}
    </button>
  );
  const tvItems = [
    ...(boards.data ?? []).map((b) => ({ label: b.name, onSelect: () => openTv(b.id) })),
    ...(boards.data?.length ? [] : [{ label: t('tvNew'), onSelect: () => void createFirst() }]),
    { label: t('tvManage'), onSelect: () => setManage(true) },
  ];

  return (
    <RelayPage>
      <CallCentreNav current="wallboard" />
      <RelayHeader
        title={t('title')}
        subtitle={t('subtitle', { date, scope, n: l?.updateEverySeconds ?? 5 })}
        actions={
          <>
            <span role="status" className="inline-flex h-7 items-center gap-2 rounded-full bg-jade-tint px-3 text-[13px] font-semibold text-jade-text">
              <span aria-hidden className="k-dot size-2 rounded-full bg-jade" />
              {t('live')}
              <span className="font-mono font-medium">{time}</span>
            </span>
            <DropdownMenu
              trigger={
                <button type="button" className={relChip} aria-label={t('queueFilter')}>
                  <QueuesIcon size={14} strokeWidth={2} aria-hidden />
                  {queue ? scope : t('allQueues')}
                  <ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden />
                </button>
              }
              items={[{ label: t('allQueues'), onSelect: () => setQueue('') }, ...(l?.queueOptions ?? []).map((q) => ({ label: q.name, onSelect: () => setQueue(q.id) }))]}
            />
            <DropdownMenu trigger={tvTrigger} align="end" items={tvItems} />
          </>
        }
      />

      {!l ? (
        <Skeleton className="h-28" />
      ) : (
        <>
          <div className="flex gap-4 max-lg:flex-wrap">
            <Kpi dark label={t('kpi.waiting')} value={num(l.waiting.count)} sub={l.waiting.count > 0 ? t('kpi.waitingSub', { age: age(l.waiting.oldestSeconds), queue: l.waiting.oldestQueue ?? '' }) : t('kpi.waitingNone')} />
            <Kpi label={t('kpi.sl')} value={l.serviceLevel.pct === null ? '—' : `${l.serviceLevel.pct}%`} edge={slBelow} subClass={slBelow ? 'text-champagne-text' : undefined} sub={l.serviceLevel.pct === null ? t('kpi.slNone') : t('kpi.slSub', { pct: l.serviceLevel.targetPct, seconds: l.serviceLevel.targetSeconds })} />
            <Kpi label={t('kpi.answered')} value={num(l.answered.answered)} sub={t('kpi.answeredSub', { n: num(l.answered.offered) })} />
            <Kpi label={t('kpi.abandoned')} value={l.abandoned.pct === null ? '—' : `${l.abandoned.pct}%`} edge={abandonedAbove} subClass={abandonedAbove ? 'text-champagne-text' : undefined} sub={t('kpi.abandonedSub', { count: l.abandoned.count, pct: l.abandoned.targetPct })} />
            <Kpi label={t('kpi.handle')} value={clock(l.avgHandle.seconds)} edge={handleSub.worse} subClass={handleSub.worse ? 'text-champagne-text' : undefined} sub={handleSub.text} />
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-5 max-lg:grid-cols-1">
            <div className="flex min-w-0 flex-col gap-5">
              <Surface>
                <div className="p-4 text-lg font-semibold">{t('queues.title')}</div>
                {l.queues.length === 0 ? (
                  <div className="px-4 pb-6"><EmptyState title={t('queues.empty')} description={t('queues.emptyHint')} /></div>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="min-w-[800px]">
                      <HeadRow cols={COLS}>
                        <span>{t('queues.queue')}</span>
                        <span className="text-right">{t('queues.waiting')}</span>
                        <span className="text-right">{t('queues.oldest')}</span>
                        <span>{t('queues.agents')}</span>
                        <span className="text-right">{t('queues.sl')}</span>
                        <span className="text-right">{t('queues.last3h')}</span>
                      </HeadRow>
                      {l.queues.map((q) => {
                        const sl = slTone(q.serviceLevelPct, q.slTargetPct);
                        const wt = waitTone(q.oldestSeconds);
                        const edge: Tone = sl === 'crit' || wt === 'crit' ? 'crit' : sl === 'warn' || wt === 'warn' ? 'warn' : 'ok';
                        return (
                          <BodyRow key={q.id} cols={COLS} min={52} className={EDGE[edge]}>
                            <span className="font-semibold">{q.name}</span>
                            <span className="text-right font-semibold tabular-nums">{q.waiting}</span>
                            <span className={cn('text-right font-semibold tabular-nums', q.waiting > 0 ? TEXT[wt] : 'text-ink')}>{q.waiting > 0 ? clock(q.oldestSeconds) : '—'}</span>
                            <span className="flex gap-3 text-[13px] whitespace-nowrap text-slate-strong tabular-nums">
                              <span><b className="text-status-available-text">{q.free}</b> {t('queues.free')}</span>
                              <span><b className="text-ink">{q.onCall}</b> {t('queues.onCall')}</span>
                              <span>{q.wrap} {t('queues.wrap')}</span>
                            </span>
                            <span className={cn('text-right font-semibold tabular-nums', TEXT[sl])}>{q.serviceLevelPct === null ? '—' : `${q.serviceLevelPct}%`}</span>
                            <span className="flex justify-end"><Spark points={q.spark} tone={sl === 'crit' ? 'crit' : 'ok'} label={t('queues.trend')} /></span>
                          </BodyRow>
                        );
                      })}
                    </div>
                  </div>
                )}
              </Surface>

              <section className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="m-0 text-lg font-semibold">{t('floor.title')}</h2>
                  <span className="text-[13px] text-slate">{t('floor.sorted')}</span>
                </div>
                {floor.length === 0 ? (
                  <p className="m-0 text-[14px] text-slate">{t('floor.empty')}</p>
                ) : (
                  <div className="grid grid-cols-4 gap-3 max-xl:grid-cols-3 max-md:grid-cols-2 max-sm:grid-cols-1">
                    {floor.map((a) => <FloorCard key={a.memberId} a={a} queueLabel={queueLabel} />)}
                  </div>
                )}
              </section>
            </div>

            <div className="flex flex-col gap-5">
              <SideCard title={t('agents.title')} action={<span className="text-[13px] text-slate tabular-nums">{t('agents.summary', { signedIn: l.agents.signedIn, rostered: l.agents.rostered })}</span>}>
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-[3px]" role="img" aria-label={t('agents.title')}>
                  {STATE_ORDER.filter((s) => l.agents.byState[s] > 0).map((s) => <span key={s} className={STATE_BAR[s]} style={{ flex: l.agents.byState[s] }} />)}
                </div>
                {STATE_ORDER.map((s) => (
                  <div key={s} className="flex items-center gap-2 text-[14px]">
                    <span aria-hidden className={cn('size-2.5 rounded-[2px]', STATE_BAR[s])} />
                    <span className="flex-1 text-slate-strong">{t(`agents.state.${s}`)}</span>
                    <span className="font-semibold tabular-nums">{l.agents.byState[s]}</span>
                  </div>
                ))}
              </SideCard>

              <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
                <h2 className="m-0 text-lg font-semibold">{t('attention.title')}</h2>
                {l.attention.length === 0 && <p className="m-0 text-[14px] text-slate">{t('attention.empty')}</p>}
                {l.attention.map((a, i) => {
                  const d = a.data;
                  const title = a.kind === 'queue_under_target' ? t('attention.underTarget', { queue: String(d.queue) })
                    : a.kind === 'break_over' ? t('attention.breakOver', { name: firstName(String(d.name)), n: Number(d.overMinutes) })
                      : t('attention.longCall', { name: firstName(String(d.name)), time: clock(Number(d.seconds)) });
                  const body = a.kind === 'queue_under_target' ? t('attention.underTargetBody', { sl: Number(d.sl), target: Number(d.target), age: clock(Number(d.oldestSeconds)), free: Number(d.free) })
                    : a.kind === 'break_over' ? t('attention.breakBody', { time: userDateTimeFormat(fmtLocale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(String(d.startedAt))), allowed: Number(d.allowed) })
                      : d.contact ? t('attention.longCallBodyContact', { queue: String(d.queue ?? ''), contact: String(d.contact) }) : t('attention.longCallBody', { queue: String(d.queue ?? '') });
                  const act = a.action;
                  const linkCls = 'w-fit cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-jade-link no-underline hover:underline';
                  return (
                    <div key={`${a.kind}-${i}`} className={cn('flex flex-col gap-1 border-t border-divider py-3 pr-0 pl-3', a.severity === 'critical' ? 'shadow-[inset_2px_0_0_var(--k-status-critical)]' : 'shadow-[inset_2px_0_0_var(--k-champagne)]')}>
                      <span className="text-[14px] font-semibold">{title}</span>
                      <span className="text-[13px] text-slate-strong">{body}</span>
                      {act?.kind === 'move_agents' && <Link href={`/${tenant}/queues?tab=queues`} className={linkCls}>{t('attention.moveAgents', { n: act.count })}</Link>}
                      {act?.kind === 'message' && (
                        <button type="button" className={linkCls} onClick={() => nudge.mutate({ memberId: act.memberId, name: String(d.name) }, { onSuccess: () => notify.success(t('attention.messageSent', { name: firstName(String(d.name)) })) })}>
                          {t('attention.message', { name: firstName(String(d.name)) })}
                        </button>
                      )}
                      {act?.kind === 'listen_in' && consoleLink.data?.url && <a href={consoleLink.data.url} target="_blank" rel="noreferrer" className={linkCls}>{t('attention.listenIn')}</a>}
                    </div>
                  );
                })}
              </section>
            </div>
          </div>
        </>
      )}

      <Sheet open={manage} onOpenChange={setManage} title={t('manage.title')} subtitle={t('manage.subtitle')}>
        <TvBoardsSheet boards={boards.data ?? []} onOpen={openTv} />
      </Sheet>
    </RelayPage>
  );
}
