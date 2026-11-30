'use client';

import { useTranslations } from 'next-intl';
import { EmptyState } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';

export type GaugeData = { kind: 'GAUGE'; value: number; target: number; pct: number; band: 'bad' | 'warn' | 'good' };
export type HeatmapData = { kind: 'HEATMAP'; xLabels: string[]; yLabels: string[]; cells: (number | null)[][]; min: number | null; max: number | null };
export type CohortData = { kind: 'COHORT'; offsets: number[]; cohorts: { key: string; label: string; size: number; retention: (number | null)[] }[] };
export type FunnelData = { kind: 'FUNNEL'; steps: { key: string; label: string; value: number; pctOfTop: number; pctOfPrevious: number | null }[] };
export type AdvancedData = GaugeData | HeatmapData | CohortData | FunnelData;

const BAND = { bad: 'var(--k-chart-crit)', warn: 'var(--k-chart-warn)', good: 'var(--k-chart-good)' } as const;

/** Progress to a target as a figure and a flat bar; the colour band says whether it is on track. No dial. */
export function Gauge({ d }: { d: GaugeData }) {
  const fmt = useFormat();
  const share = Math.max(0, Math.min(1, d.pct / 100));
  return (
    <div className="flex size-full flex-col justify-end gap-2 pb-2" data-testid="gauge" data-band={d.band}>
      <div className="text-[34px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{fmt.number(d.pct, { maximumFractionDigits: 1 })}<span className="ml-0.5 text-base font-normal text-slate">%</span></div>
      <div className="h-2 rounded-[2px] bg-chart-grid" role="img" aria-label={`${d.pct}%`}><div className="h-full rounded-[2px]" style={{ width: `${share * 100}%`, backgroundColor: BAND[d.band] }} /></div>
      <div className="text-[13px] text-slate">{fmt.number(d.value)} / {fmt.number(d.target)}</div>
    </div>
  );
}

/** Colour intensity is the cell's position between the minimum and maximum, via opacity on a token colour. */
export function Heatmap({ d }: { d: HeatmapData }) {
  const t = useTranslations('dashboards');
  const fmt = useFormat();
  if (!d.cells.length) return <EmptyState title={t('noData')} />;
  const span = (d.max ?? 0) - (d.min ?? 0) || 1;
  return (
    <div className="overflow-auto" data-testid="heatmap">
      <table className="text-xs">
        <thead><tr><th />{d.xLabels.map((x) => <th key={x} className="px-2 py-1 font-medium">{x}</th>)}</tr></thead>
        <tbody>{d.yLabels.map((y, i) => (
          <tr key={y}>
            <th className="whitespace-nowrap px-2 py-1 text-left font-medium">{y}</th>
            {d.cells[i]!.map((v, j) => (
              <td key={j} className="size-8 min-w-8 border border-surface text-center tabular-nums" style={{ backgroundColor: v === null ? 'transparent' : `color-mix(in srgb, var(--k-seq-4) ${Math.round(15 + ((v - (d.min ?? 0)) / span) * 85)}%, transparent)` }}>
                {v === null ? '' : fmt.number(v, { maximumFractionDigits: 1 })}
              </td>
            ))}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function Cohort({ d }: { d: CohortData }) {
  const t = useTranslations('dashboards');
  if (!d.cohorts.length) return <EmptyState title={t('noData')} />;
  return (
    <div className="overflow-auto" data-testid="cohort">
      <table className="text-xs">
        <thead><tr><th className="px-2 py-1 text-left font-medium">{t('cohort')}</th><th className="px-2 py-1 font-medium">{t('size')}</th>{d.offsets.map((o) => <th key={o} className="px-2 py-1 font-medium">+{o}</th>)}</tr></thead>
        <tbody>{d.cohorts.map((c) => (
          <tr key={c.key}>
            <th className="whitespace-nowrap px-2 py-1 text-left font-medium">{c.label}</th><td className="px-2 py-1 text-center tabular-nums">{c.size}</td>
            {c.retention.map((r, i) => (
              <td key={i} className="min-w-10 border border-surface px-1 py-1 text-center tabular-nums" style={{ backgroundColor: r === null ? 'transparent' : `color-mix(in srgb, var(--k-seq-4) ${Math.round(10 + (r / 100) * 90)}%, transparent)` }}>{r === null ? '' : `${r}%`}</td>
            ))}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function FunnelSteps({ d }: { d: FunnelData }) {
  const fmt = useFormat();
  return (
    <ol className="flex size-full flex-col justify-center gap-1" data-testid="funnel">
      {d.steps.map((s) => (
        <li key={s.key} className="flex items-center gap-2 text-sm">
          <span className="w-28 truncate">{s.label}</span>
          <span className="h-[18px] rounded-[2px] bg-chart-1" style={{ width: `${Math.max(2, s.pctOfTop)}%` }} /><span className="font-semibold tabular-nums">{fmt.number(s.value)}</span>
          <span className="text-fg-muted">{s.pctOfPrevious === null ? '' : `${s.pctOfPrevious}%`}</span>
        </li>
      ))}
    </ol>
  );
}

export function AdvancedWidget({ d }: { d: AdvancedData }) {
  if (d.kind === 'GAUGE') return <Gauge d={d} />;
  if (d.kind === 'HEATMAP') return <Heatmap d={d} />;
  if (d.kind === 'COHORT') return <Cohort d={d} />;
  return <FunnelSteps d={d} />;
}
