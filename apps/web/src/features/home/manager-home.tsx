'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ApprovalsIcon, BoardIcon, cn, ForecastIcon, LeaderboardIcon, WallboardIcon } from '@kasuwa/ui';
import { initialsOf, pct, stageLabel } from './home-format';
import { useHomePrefs } from './home-prefs';
import { NoRate } from './no-rate';
import type { NeedsActions } from './needs-you';
import { NeedsCard, RecentWidget } from './rep-home';
import type { TodayData } from './today-data';
import { useHomeFigures, useTodayApprovals } from './today-extra';
import { compactMoney, type NeedItem } from './today-model';
import { span, WButton, Widget, WidgetGrid } from './widget';

const eyebrow = 'flex items-center gap-1.5 text-[12px] font-medium tracking-[0.06em] text-slate uppercase';

/** The period, currency and figures every manager widget reads (one cached request, shared by the widgets). */
function useTeamFigures() {
  const { range, currency } = useHomePrefs('quarter');
  const q = useHomeFigures('team', range, currency);
  const tr = useTranslations('home.dash.range');
  const d = q.data;
  const cur = d?.currency ?? currency;
  return { q, d, team: d?.team, cur, range, periodLabel: range === 'quarter' && d?.periodName ? d.periodName : tr(range) };
}

function ForecastVsQuota({ tenant }: { tenant: string }) {
  const t = useTranslations('home.dash.forecast');
  const locale = useLocale();
  const { d, team, cur, periodLabel } = useTeamFigures();
  const a = team?.amounts ?? { CLOSED: 0, COMMIT: 0, BEST_CASE: 0, PIPELINE: 0 };
  const s = { won: a.CLOSED, commit: a.COMMIT, best: a.BEST_CASE, quota: team?.quota ?? 0 };
  const money = (minor: number) => compactMoney(String(Math.round(minor)), cur, locale);
  const has = s.quota > 0;
  const w = Math.min(100, (s.won / s.quota) * 100);
  const c = Math.min(100 - w, (Math.max(0, s.commit - s.won) / s.quota) * 100);
  const b = Math.min(100 - w - c, (Math.max(0, s.best - s.commit) / s.quota) * 100);
  const tiles: { swatch: string; label: string; value: number; sub: string }[] = [
    { swatch: 'bg-chart-1', label: t('won'), value: s.won, sub: t('ofQuota', { pct: pct(s.won, s.quota) }) },
    { swatch: 'bg-chart-2', label: t('commit'), value: s.commit, sub: t('ofQuota', { pct: pct(s.commit, s.quota) }) },
    { swatch: 'bg-chart-3', label: t('best'), value: s.best, sub: t('ofQuota', { pct: pct(s.best, s.quota) }) },
    { swatch: 'bg-ring-control', label: t('quota'), value: s.quota, sub: t('target', { period: periodLabel }) },
  ];
  return (
    <Widget icon={ForecastIcon} title={t('title')} subtitle={d ? t('subtitle', { period: periodLabel }) : t('subtitleNone')} menuHref={`/${tenant}/revenue/forecast`} gap={4} className={span[8]} testId="widget-forecast">
      {d && d.noRate.length > 0 ? (
        <NoRate from={d.noRate} to={cur} />
      ) : !d ? (
        <p className="m-0 text-[14px] text-slate">…</p>
      ) : !has ? (
        <p className="m-0 text-[14px] text-slate">{t('empty')} <Link href={`/${tenant}/revenue/forecast`} className="font-medium text-jade-link hover:underline">{t('open')}</Link></p>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3 max-xl:grid-cols-2">
            {tiles.map((x) => (
              <div key={x.label} className="flex flex-col gap-1 rounded-[12px] bg-surface-sunken px-4 py-3">
                <span className={eyebrow}><span className={cn('size-2 rounded-[2px]', x.swatch)} />{x.label}</span>
                <span className="text-[24px] font-semibold tabular-nums">{money(x.value)}</span>
                <span className="text-[13px] text-slate tabular-nums">{x.sub}</span>
              </div>
            ))}
          </div>
          <div className="relative h-4 overflow-hidden rounded-[4px] bg-divider" role="img" aria-label={t('barLabel')}>
            <span className="absolute inset-y-0 left-0 bg-chart-1" style={{ width: `${w}%` }} />
            <span className="absolute inset-y-0 bg-chart-2" style={{ left: `${w}%`, width: `${c}%` }} />
            <span className="absolute inset-y-0 [background:repeating-linear-gradient(135deg,var(--k-chart-3)_0_4px,transparent_4px_8px)]" style={{ left: `${w + c}%`, width: `${b}%` }} />
          </div>
          <span className="text-[13px] text-slate-strong">
            {t.rich('summary', { commit: pct(s.commit, s.quota), best: pct(s.best, s.quota), short: money(Math.max(0, s.quota - s.best)), b: (x) => <span className="font-semibold text-ink">{x}</span> })}
          </span>
        </>
      )}
    </Widget>
  );
}

function Approvals({ tenant }: { tenant: string }) {
  const t = useTranslations('home.dash.approvals');
  const { items, decide } = useTodayApprovals(true);
  const shown = items.slice(0, 3);
  const when = (iso: string) => {
    const d = new Date(iso);
    return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  };
  return (
    <Widget icon={ApprovalsIcon} title={t('title')} subtitle={t('subtitle', { count: items.length })} menuHref={`/${tenant}/approvals`} className={span[4]} testId="widget-approvals">
      {shown.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('empty')}</p>
      ) : (
        <div className="flex flex-col">
          {shown.map((a, i) => (
            <div key={a.id} className={cn('flex flex-col gap-2 py-3', i < shown.length - 1 && 'border-b border-divider')}>
              <span className="text-[14px] font-semibold">{a.recordLabel ? `${a.processName} · ${a.recordLabel}` : a.processName}</span>
              <span className="text-[13px] text-slate tabular-nums">{[a.submitterName, when(a.submittedAt)].filter(Boolean).join(' · ')}</span>
              <div className="flex gap-2">
                <WButton height={32} variant={i === 0 ? 'primary' : 'secondary'} disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, decision: 'approve' })}>{t('approve')}</WButton>
                {/* A decline needs a reason, which the approvals inbox collects. */}
                <WButton height={32} variant="ghost" href={`/${tenant}/approvals`}>{t('decline')}</WButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </Widget>
  );
}

const STAGE_ORDER = ['QUALIFICATION', 'DISCOVERY', 'PROPOSAL', 'NEGOTIATION', 'CONTRACT'];

/** Open deals due to close in the chosen period, by stage, in the chosen currency. */
function PipelineByStage({ tenant }: { tenant: string }) {
  const t = useTranslations('home.dash.pipeline');
  const locale = useLocale();
  const { d, team, cur } = useTeamFigures();
  const pipe = team?.pipeline;
  const rows = [...(pipe?.stages ?? [])].sort((a, b) => (STAGE_ORDER.indexOf(a.stage) + 1 || 99) - (STAGE_ORDER.indexOf(b.stage) + 1 || 99));
  const max = Math.max(1, ...rows.map((r) => r.total));
  const noRate = !!d && d.noRate.length > 0;
  return (
    <Widget
      icon={BoardIcon} title={t('title')} menuHref={`/${tenant}/objects/opportunity`} className={span[6]} testId="widget-pipeline"
      subtitle={t('subtitle', { total: pipe && !noRate ? compactMoney(String(pipe.openTotal), cur, locale) : '—' })}
    >
      {noRate ? (
        <NoRate from={d!.noRate} to={cur} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{d ? t('empty') : '…'}</p>
      ) : (
        <div className="flex flex-col">
          {rows.map((r) => (
            <div key={r.stage} className="grid h-8 grid-cols-[96px_minmax(0,1fr)_72px_72px] items-center gap-3 text-[13px]">
              <span className="truncate text-slate-strong">{r.name && r.name !== r.stage ? r.name : stageLabel(r.stage)}</span>
              <span className="h-3"><span className="block h-full rounded-r-[3px] bg-chart-1" style={{ width: `${Math.max(2, (r.total / max) * 100)}%` }} /></span>
              <span className="text-right text-slate tabular-nums">{t('deals', { count: r.count })}</span>
              <span className="text-right font-semibold tabular-nums">{compactMoney(String(r.total), cur, locale)}</span>
            </div>
          ))}
        </div>
      )}
    </Widget>
  );
}

function Leaderboard({ tenant }: { tenant: string }) {
  const t = useTranslations('home.dash.leaderboard');
  const locale = useLocale();
  const { d, team, cur, periodLabel } = useTeamFigures();
  const rows = (team?.leaderboard ?? []).filter((r) => r.closed > 0 || (r.quota ?? 0) > 0);
  return (
    <Widget icon={LeaderboardIcon} title={t('title')} subtitle={t('subtitle', { period: periodLabel })} menuHref={`/${tenant}/revenue/forecast`} className={span[6]} testId="widget-leaderboard">
      {d && d.noRate.length > 0 ? (
        <NoRate from={d.noRate} to={cur} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{d ? t('empty') : '…'}</p>
      ) : (
        <div className="flex flex-col">
          {rows.map((r, i) => {
            const share = r.quota ? Math.min(100, pct(r.closed, r.quota)) : 0;
            return (
              <div key={r.memberId} className={cn('grid min-h-11 grid-cols-[20px_28px_minmax(0,1fr)_72px] items-center gap-3', i < rows.length - 1 && 'border-b border-divider')}>
                <span className="text-[13px] text-slate tabular-nums">{i + 1}</span>
                <span className="flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{initialsOf(r.name)}</span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-[14px] font-medium">{r.name}</span>
                  <span className="h-1 rounded-[2px] bg-divider"><span className="block h-full rounded-[2px] bg-chart-1" style={{ width: `${share}%` }} /></span>
                </span>
                <span className="flex flex-col items-end">
                  <span className="text-[14px] font-semibold tabular-nums">{compactMoney(String(r.closed), cur, locale)}</span>
                  {r.quota ? <span className="text-[12px] whitespace-nowrap text-slate tabular-nums">{t('ofQuota', { pct: pct(r.closed, r.quota) })}</span> : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Widget>
  );
}

/** Sales manager Home: team forecast against quota, approvals waiting, pipeline by stage and the leaderboard; the personal needs list follows. */
function Floor({ data, tenant }: { data: TodayData; tenant: string }) {
  const t = useTranslations('home.floor');
  const fl = data.floor;
  if (!fl) return null;
  const mm = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const tiles = [
    [t('serviceLevel'), fl.slaPercent === null ? '—' : `${Math.round(fl.slaPercent)}%`],
    [t('waiting'), String(fl.callsWaiting)],
    [t('longestWait'), mm(fl.longestWaitSeconds)],
    [t('agentsAvailable'), t('ofTotal', { available: fl.agents.byState.AVAILABLE ?? 0, total: fl.agents.total })],
  ];
  return (
    <Widget icon={WallboardIcon} title={t('cardTitle')} subtitle={t('liveLabel')} menuHref={`/${tenant}/wallboards`} className={span[12]} testId="widget-floor">
      <div className="grid grid-cols-4 gap-3 max-xl:grid-cols-2">
        {tiles.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-1 rounded-[12px] bg-surface-sunken px-4 py-3">
            <span className={eyebrow}>{label}</span>
            <span className="text-[24px] font-semibold tabular-nums">{value}</span>
          </div>
        ))}
      </div>
    </Widget>
  );
}

export function ManagerHome({ data, needs, actions, tenant, headline, clear }: { data: TodayData; needs: NeedItem[]; actions: NeedsActions; tenant: string; headline: ReactNode; clear: ReactNode }) {
  return (
    <WidgetGrid>
      <ForecastVsQuota tenant={tenant} />
      <Approvals tenant={tenant} />
      <PipelineByStage tenant={tenant} />
      <Leaderboard tenant={tenant} />
      <Floor data={data} tenant={tenant} />
      <NeedsCard needs={needs} actions={actions} clear={clear} lead={headline} className={span[8]} />
      <RecentWidget tenant={tenant} className={span[4]} />
    </WidgetGrid>
  );
}
