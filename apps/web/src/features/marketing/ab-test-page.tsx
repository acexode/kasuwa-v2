'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import { CheckIcon, DropdownMenu, MoreIcon, PaperPlaneIcon, Skeleton, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { dayTime } from '@/features/relay/detail-ui';
import { Crumbs, Pill, RelayPage, Surface, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { useMk, useMkAction } from './hooks';
import { MarketingNav } from './marketing-nav';
import { moneyText, pctText } from './mkt-c-ui';
import { useConfirm } from '@/shell/confirm';

type Variant = { id: string; label: string; name: string; body: string; sent: number; read: number | null; replied: number; bought: number; revenueMinor: string; x: number; rate: number; low: number; high: number };
export type AbDetail = {
  legacy: boolean; id: string; name: string; channel: 'whatsapp' | 'sms' | 'email'; variable: string; status: 'draft' | 'testing' | 'done'; segmentName: string | null; testPercent: number;
  metric: 'reply' | 'read' | 'bought' | 'open' | 'click'; measureHours: number; confidenceThreshold: number; autoSendAt: string | null; startedAt: string | null; endedAt: string | null; winnerSentAt: string | null;
  measureEndsAt: string | null; measureElapsed: boolean; winnerVariantId: string | null; phase: 'draft' | 'running' | 'pick' | 'done';
  counts: { tested: number; sent: number; waiting: number; skipped: number; perVariant: Record<string, number> };
  variants: Variant[];
  verdict: { leaderId: string | null; runnerUpId: string | null; confidence: number; upliftPts: number; significant: boolean; thresholdPct: number; leaderLabel: string | null; runnerUpLabel: string | null; confidencePct: number; extraEvents: number | null; extraRevenueMinor: string | null };
  series: { label: string; points: { at: string; rate: number }[] }[];
  cost: { unitMinor: number; currencyCode: string; soFarMinor: string; winnerSendMinor: string };
  draft: { audience: number | null; excluded: Record<string, number> } | null;
  consent: boolean;
};

const card = 'flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]';
const hm = (iso: string, locale: string, tz: string) => userDateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(iso));
/** The sample name the preview shows in place of merge fields. */
export const preview = (body: string): string => body.replace(/\{\{\s*(?:person\.name\.firstName|first_name)\s*\}\}/g, 'Amaka').replace(/\{\{[^}]*\}\}/g, '…');
const GRID_STEPS = [0.5, 1, 2, 4, 5, 10, 20, 25, 50, 100];

/** Cumulative rate per version since the test started; y axis in three even steps, x axis labelled by the hour. */
function RateChart({ series, leaderLabel, locale, tz, nowLabel, empty }: { series: AbDetail['series']; leaderLabel: string | null; locale: string; tz: string; nowLabel: string; empty: string }) {
  const pts = series[0]?.points ?? [];
  if (pts.length < 2) return <p className="m-0 py-10 text-center text-md text-slate">{empty}</p>;
  const max = Math.max(0.0001, ...series.flatMap((s) => s.points.map((p) => p.rate))) * 100;
  const step = GRID_STEPS.find((s) => s * 3 >= max) ?? 100;
  const top = step * 3;
  const y = (rate: number) => 200 - ((rate * 100) / top) * 171;
  const x = (i: number) => (i / (pts.length - 1)) * 760;
  const every = Math.ceil(pts.length / 7);
  return (
    <svg viewBox="-40 -10 820 234" className="block w-full font-sans" role="img" aria-label={series.map((s) => s.label).join(' / ')}>
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <line x1={0} x2={760} y1={200 - i * 57} y2={200 - i * 57} className="stroke-divider" />
          <text x={-8} y={204 - i * 57} textAnchor="end" fontSize={12} className="fill-slate">{`${Math.round(step * i * 10) / 10}%`}</text>
        </g>
      ))}
      {pts.map((p, i) => (i % every === 0 || i === pts.length - 1) && (
        <text key={p.at} x={x(i)} y={220} textAnchor="middle" fontSize={12} className="fill-slate">{i === pts.length - 1 ? nowLabel : hm(p.at, locale, tz)}</text>
      ))}
      {series.map((s) => {
        const lead = s.label === leaderLabel;
        const last = s.points[s.points.length - 1]!;
        return (
          <g key={s.label}>
            <path d={s.points.map((p, i) => `${i ? 'L' : 'M'}${Math.round(x(i))},${Math.round(y(p.rate))}`).join(' ')} fill="none" strokeWidth={lead ? 2.5 : 2} className={lead ? 'stroke-jade' : 'stroke-slate'} />
            <text x={766} y={Math.round(y(last.rate)) + 4} fontSize={12} fontWeight={600} className={lead ? 'fill-jade-text' : 'fill-slate-strong'}>{s.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function AbTestPage({ id }: { id: string }) {
  const t = useTranslations('mktC');
  const d = useTranslations('mktC.test');
  const confirm = useConfirm();
  const f = useFormat();
  const tenant = getTenant();
  const qc = useQueryClient();
  const q = useMk<AbDetail>(`/marketing/ab-tests/${id}`);
  const start = useMkAction(() => api.post(`/marketing/ab-tests/${id}/start`), { success: d('started') });
  const send = useMkAction((x: { variantId: string; force?: boolean }) => api.post(`/marketing/ab-tests/${id}/send-winner`, x), { success: d('winnerSent') });
  const end = useMkAction(() => api.post(`/marketing/ab-tests/${id}/end`), { success: d('ended') });
  const r = q.data;
  const crumbs = [{ label: t('ab.title'), href: `/${tenant}/marketing/ab-tests` }];
  if (!r) {
    return <RelayPage><MarketingNav current="abTests" />{q.isError ? <p className="m-0 text-md text-slate">{d('notFound')}</p> : <Skeleton className="h-64" />}</RelayPage>;
  }
  const v = r.verdict;
  const leader = r.variants.find((x) => x.id === v.leaderId);
  const runner = r.variants.find((x) => x.id === v.runnerUpId);
  const hasData = !!leader && leader.sent > 0;
  const sure = r.status === 'draft' ? null : v.confidencePct;
  const noun = t(`metricNoun.${r.metric}`);
  const metricRate = t(`metricRate.${r.metric}`);
  const at = (iso: string | null) => (iso ? dayTime(iso, f.locale, f.timeZone) : '—');
  const clock = (iso: string | null) => (iso ? hm(iso, f.locale, f.timeZone) : '—');
  const pill: { tone: PillTone; text: string } = r.phase === 'draft' ? { tone: 'neutral', text: d('pill.draft') } : r.phase === 'done' ? { tone: 'jade', text: d('pill.done') }
    : v.significant && r.measureElapsed ? { tone: 'champagne', text: d('pill.ready') } : r.phase === 'pick' ? { tone: 'champagne', text: d('pill.decide') } : { tone: 'neutral', text: d('pill.running') };
  const channelName = t(`channel.${r.channel}`);
  const subtitle = r.phase === 'draft' ? d('subtitleDraft', { channel: channelName, segment: r.segmentName ?? '—', percent: r.testPercent })
    : r.channel === 'email' ? d('subtitleEmail', { tested: f.number(r.counts.tested), percent: r.testPercent, waiting: f.number(r.counts.waiting) })
      : d('subtitle', { channel: channelName, segment: r.segmentName ?? '—', tested: f.number(r.counts.tested), percent: r.testPercent, waiting: f.number(r.counts.waiting) });
  const canSend = r.status === 'testing' && r.counts.waiting > 0;
  const sendBest = () => leader && send.mutate({ variantId: leader.id });
  const anyway = async (x: Variant) => { if (await confirm({ title: d('confirmAnyway', { bar: r.confidenceThreshold, label: x.label }) })) send.mutate({ variantId: x.id, force: true }); };
  const money = (minor: string | number) => moneyText(minor, r.cost.currencyCode || 'NGN', f.locale);
  const second = (x: Variant) => (r.metric === 'reply' ? [d('read'), x.read == null || !x.sent ? '—' : `${Math.round((x.read / x.sent) * 100)}%`] : [d('replied'), x.sent ? `${Math.round((x.replied / x.sent) * 100)}%` : '—']);
  const overlap = leader && runner ? leader.low <= runner.high && runner.low <= leader.high : false;
  const rangeMax = Math.max(0.01, ...r.variants.map((x) => x.high)) * 1.1;
  const pos = (n: number) => `${(n / rangeMax) * 100}%`;
  const leading = (x: Variant) => v.significant && v.leaderId === x.id;
  const winnerId = r.winnerVariantId;

  const steps = [
    { done: r.status !== 'draft', title: d('s1', { percent: r.testPercent }), sub: r.status === 'draft' ? d('s1Draft') : d('s1Sub', { counts: r.variants.map((x) => d('s1Got', { n: f.number(r.counts.perVariant[x.id] ?? 0), label: x.label })).join(', ') }) },
    { done: r.status !== 'draft' && r.measureElapsed, title: d('s2', { metric: t(`metricRateLower.${r.metric}`), hours: r.measureHours }),
      sub: r.status === 'draft' ? d('s2Draft') : r.measureElapsed ? d('s2Done', { when: clock(r.measureEndsAt), pct: v.confidencePct }) : d('s2Running', { when: clock(r.measureEndsAt), pct: v.confidencePct }) },
    { done: r.status === 'done', title: d('s3', { percent: 100 - r.testPercent }),
      sub: r.winnerSentAt ? d('s3Sent', { label: r.variants.find((x) => x.id === winnerId)?.label ?? '', when: at(r.winnerSentAt) }) : r.status === 'done' ? d('s3Ended') : r.autoSendAt && leader ? d('s3Auto', { label: leader.label, when: clock(r.autoSendAt) }) : d('s3Wait') },
  ];

  return (
    <RelayPage>
      <MarketingNav current="abTests" />
      <header className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('marketing'), href: `/${tenant}/marketing` }, ...crumbs, r.name]} />
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">{r.name}</h1>
            <Pill tone={pill.tone}>{pill.text}</Pill>
          </div>
          <span className="text-md text-slate tabular-nums">{subtitle}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.status === 'draft' && <button type="button" className={relPrimary} disabled={start.isPending || !r.consent} onClick={() => start.mutate(undefined)}>{d('start')}</button>}
          {canSend && r.measureElapsed && <button type="button" className={relBtn} onClick={() => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') })}>{d('keepTesting')}</button>}
          {canSend && v.significant && leader && <button type="button" className={relPrimary} disabled={send.isPending} onClick={sendBest}><PaperPlaneIcon size={16} aria-hidden />{d('sendWinner', { label: leader.label, n: f.number(r.counts.waiting) })}</button>}
          {r.status === 'testing' && (
            <DropdownMenu align="end" trigger={<button type="button" aria-label={t('ab.actions')} className={cn(relBtn, 'w-9 px-0')}><MoreIcon size={16} aria-hidden /></button>}
              items={[...(canSend && !v.significant ? r.variants.map((x) => ({ label: d('sendAnyway', { label: x.label }), onSelect: () => anyway(x) })) : []), ...(!r.legacy ? [{ label: d('endTest'), onSelect: () => end.mutate(undefined) }] : [])]} />
          )}
        </div>
      </header>

      {r.draft && (
        <section className={card}>
          <h2 className="m-0 text-lg font-semibold">{d('draftTitle')}</h2>
          <span className="text-md">{r.draft.audience == null ? d('draftUnknown') : d('draftAudience', { n: f.number(r.draft.audience) })}</span>
          {Object.entries(r.draft.excluded).map(([k, n]) => <span key={k} className="text-[13px] text-slate">{d('draftExcluded', { n: f.number(n), reason: d(`exclude.${k}` as never) })}</span>)}
          {!r.consent && <span className="text-[13px] text-champagne-text">{d('draftConsentOff')}</span>}
        </section>
      )}

      <div className="flex gap-5 max-lg:flex-col">
        {r.variants.map((x, i) => {
          const win = leading(x) || winnerId === x.id;
          const rest = [second(x), [d('bought'), String(x.bought)], [d('revenue'), money(x.revenueMinor)]];
          return (
            <div key={x.id} className={cn('flex min-w-[220px] flex-1 flex-col gap-4 rounded-card bg-surface p-5', win ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)]')}>
              <div className="flex items-center gap-2">
                <span className={cn('flex size-7 items-center justify-center rounded-[8px] font-bold', win ? 'bg-jade text-white' : 'bg-surface-sunken text-slate-strong')}>{x.label}</span>
                <span className="flex-1 truncate text-lg font-semibold">{x.name}</span>
                {win && <Pill tone="jade">{winnerId === x.id ? d('winner') : d('leading')}</Pill>}
              </div>
              {x.body && <div className="rounded-[10px] bg-wa-wallpaper p-3"><div className="rounded-[8px] bg-surface px-3 py-2 text-[14px] leading-normal whitespace-pre-wrap text-ink">{preview(x.body)}</div></div>}
              <div className="flex gap-3">
                <span className="flex flex-1 flex-col gap-0.5"><span className="text-[12px] text-slate">{metricRate}</span><span className={cn('text-2xl font-semibold tabular-nums', win && 'text-jade-text')}>{x.sent ? pctText(x.rate) : '—'}</span></span>
                {rest.map(([label, value]) => <span key={label} className="flex flex-1 flex-col gap-0.5"><span className="text-[12px] text-slate">{label}</span><span className="text-lg font-semibold tabular-nums">{value}</span></span>)}
              </div>
              <span className="sr-only">{i}</span>
            </div>
          );
        })}
      </div>

      {r.status !== 'draft' && (
        <div className={cn('flex items-center gap-6 rounded-card px-6 py-5 max-lg:flex-col max-lg:items-start', v.significant ? 'bg-jade-tint shadow-[inset_0_0_0_1px_var(--k-jade)]' : 'bg-surface-sunken shadow-[inset_0_0_0_1px_var(--k-ring)]')}>
          <span className="flex flex-col gap-0.5">
            <span className={cn('text-[12px] font-semibold tracking-[0.06em] uppercase', v.significant ? 'text-jade-text' : 'text-slate')}>{d('verdictEyebrow')}</span>
            <span className="text-2xl font-semibold tabular-nums">
              {!hasData ? d('verdictEmpty') : v.significant ? d('verdictWin', { label: leader.label, pts: Math.round(v.upliftPts * 10) / 10, noun }) : d('verdictNone')}
            </span>
          </span>
          <span className="flex-1 text-md leading-normal text-slate-strong">
            {!hasData ? d('verdictEmptyBody') : v.significant
              ? d.rich('verdictBody', {
                pct: v.confidencePct, bar: v.thresholdPct, label: leader.label, other: runner?.label ?? '', n: f.number(r.counts.waiting), noun, extra: f.number(v.extraEvents ?? 0),
                revenue: v.extraRevenueMinor && Number(v.extraRevenueMinor) > 0 ? d('verdictRevenue', { amount: money(v.extraRevenueMinor) }) : '',
                b: (c) => <b className="text-ink">{c}</b>,
              })
              : d('verdictNoneBody', { label: leader.label, pts: Math.round(v.upliftPts * 10) / 10, pct: v.confidencePct, bar: v.thresholdPct })}
          </span>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-5 max-lg:grid-cols-1">
        <section className={card}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-lg font-semibold">{d('chart', { metric: metricRate })}</span>
            {r.startedAt && <span className="text-[13px] text-slate">{d('chartStarted', { when: at(r.startedAt) })}</span>}
          </div>
          <RateChart series={r.series} leaderLabel={v.significant ? v.leaderLabel : null} locale={f.locale} tz={f.timeZone} nowLabel={d('now')} empty={d('chartEmpty')} />
        </section>
        <section className="flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <span className="pb-1 text-lg font-semibold">{d('how')}</span>
          {steps.map((s, i) => (
            <div key={i} className="flex gap-3 border-t border-divider py-2.5">
              <span className={cn('flex size-6 flex-none items-center justify-center rounded-full text-[12px] font-semibold', s.done ? 'bg-jade text-white' : 'text-slate-strong shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')}>{s.done ? <CheckIcon size={14} aria-hidden /> : i + 1}</span>
              <span className="flex flex-col gap-0.5"><span className="text-[14px] font-medium">{s.title}</span><span className="text-[12px] text-slate">{s.sub}</span></span>
            </div>
          ))}
          {r.cost.currencyCode && r.channel !== 'email' && (
            <>
              <div className="flex justify-between gap-3 py-1.5 text-[14px]"><span className="text-slate-strong">{d('costSoFar')}</span><span className="tabular-nums">{money(r.cost.soFarMinor)}</span></div>
              <div className="flex justify-between gap-3 py-1.5 text-[14px]"><span className="text-slate-strong">{d('costWinner')}</span><span className="tabular-nums">{r.counts.waiting ? `≈ ${money(r.cost.winnerSendMinor)}` : money(0)}</span></div>
            </>
          )}
        </section>
      </div>

      {hasData && (
        <Surface className="flex flex-col gap-4 p-5">
          <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{d('details')}</h2><span className="text-[13px] text-slate">{d('detailsNote', { metric: metricRate })}</span></div>
          <div className="flex flex-col">
            {r.variants.map((x) => (
              <div key={x.id} className="grid h-12 grid-cols-[170px_minmax(0,1fr)_70px] items-center gap-4 max-sm:grid-cols-[90px_minmax(0,1fr)_56px]">
                <span className="truncate text-[15px] font-medium">{x.label} · {x.name}</span>
                <span className="relative h-1 rounded-[2px] bg-divider">
                  <span className={cn('absolute top-0 h-1 rounded-[2px]', leading(x) ? 'bg-jade/40' : 'bg-slate/40')} style={{ left: pos(x.low), width: `calc(${pos(x.high)} - ${pos(x.low)})` }} />
                  <span className={cn('absolute -top-1 size-3 -translate-x-1/2 rounded-full shadow-[0_0_0_2px_var(--k-surface)]', leading(x) ? 'bg-jade' : 'bg-slate-strong')} style={{ left: pos(x.rate) }} />
                </span>
                <span className="text-right text-[16px] font-semibold tabular-nums">{x.sent ? pctText(x.rate) : '—'}</span>
              </div>
            ))}
          </div>
          <p className="m-0 text-[13px] text-slate">{overlap ? d('overlap') : d('apart')}</p>
          <div role="table" className="overflow-x-auto rounded-[10px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <div role="row" className="grid bg-surface-sunken" style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${r.variants.length}, minmax(110px,160px))` }}>
              <span className="h-9" />
              {r.variants.map((x) => <span key={x.id} className="flex h-9 items-center justify-end px-3 text-[12px] font-medium tracking-[0.06em] whitespace-nowrap text-slate uppercase">{x.label} · {x.name}</span>)}
            </div>
            {(['sent', 'read', 'replied', 'bought', 'revenue'] as const).map((k) => (
              <div key={k} role="row" className="grid border-t border-divider" style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${r.variants.length}, minmax(110px,160px))` }}>
                <span className="flex h-[35px] items-center px-3 text-[14px]">{d(`rows.${k}`)}</span>
                {r.variants.map((x) => (
                  <Fragment key={x.id}>
                    <span className={cn('flex h-[35px] items-center justify-end px-3 text-[14px] tabular-nums', leading(x) && 'font-semibold')}>
                      {k === 'sent' ? f.number(x.sent) : k === 'read' ? (x.read == null ? '—' : f.number(x.read)) : k === 'replied' ? f.number(x.replied) : k === 'bought' ? f.number(x.bought) : money(x.revenueMinor)}
                    </span>
                  </Fragment>
                ))}
              </div>
            ))}
          </div>
          <p className="m-0 text-[12px] text-slate">{sure === null ? '' : d('method')}</p>
        </Surface>
      )}
    </RelayPage>
  );
}
