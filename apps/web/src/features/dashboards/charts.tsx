'use client';

import { useTranslations } from 'next-intl';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import type { ChartResult } from '@/features/views/data';

// Series colours come from design tokens (CSS variables) so charts follow the theme.
const PALETTE = ['var(--k-chart-1)', 'var(--k-chart-2)', 'var(--k-chart-3)', 'var(--k-chart-4)', 'var(--k-chart-5)', 'var(--k-chart-6)'];
const GRID = 'var(--k-chart-grid)';
const AXIS = { fontSize: 11, fill: 'var(--k-chart-label)' };

export type ChartKind = 'BAR' | 'LINE' | 'PIE' | 'FUNNEL';

/** Converts chart points to recharts rows; money arrives in minor units and is shown in major units. */
export function toRows(res: ChartResult, scaleMoney: boolean): Record<string, unknown>[] {
  const k = scaleMoney && res.meta.valueType === 'CURRENCY' ? 100 : 1;
  return res.points.map((p) => ({
    name: p.label,
    value: p.value === null ? null : p.value / k,
    ...Object.fromEntries(Object.entries(p.series ?? {}).map(([s, v]) => [s, v === null ? null : v / k])),
  }));
}

export function Chart({ kind, res }: { kind: ChartKind; res: ChartResult }) {
  const t = useTranslations('dashboards');
  const fmt = useFormat();
  const rows = toRows(res, true);
  if (!rows.length) return <EmptyState title={t('noData')} />;
  const fmtVal = (v: unknown) => (typeof v === 'number' ? fmt.number(v, { maximumFractionDigits: 2 }) : String(v ?? ''));
  const series = res.seriesKeys.length ? res.seriesKeys : ['value'];

  // One colour, many categories: a ranked bar list reads faster than columns, and part-to-whole needs no donut.
  if ((kind === 'BAR' && !res.seriesKeys.length) || kind === 'PIE' || kind === 'FUNNEL') {
    const vals = rows.map((r) => Number(r.value ?? 0));
    const max = Math.max(...vals, 1);
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    return (
      <ul className="flex h-full flex-col justify-center gap-2" aria-label={kind === 'FUNNEL' ? t('funnel') : undefined} data-testid="bar-list">
        {rows.map((r, i) => (
          <li key={String(r.name)} className="grid grid-cols-[minmax(72px,28%)_minmax(0,1fr)_auto] items-center gap-3 text-[13px]">
            <span className="truncate text-slate-strong">{String(r.name)}</span>
            <span className="h-[18px] rounded-[2px] bg-chart-1" style={{ width: `${Math.max(2, (vals[i]! / (kind === 'PIE' ? total : max)) * 100)}%` }} />
            <span className="font-semibold tabular-nums">{fmtVal(r.value)}{kind === 'PIE' ? <span className="ml-1.5 font-normal text-slate">{Math.round((vals[i]! / total) * 100)}%</span> : null}</span>
          </li>
        ))}
      </ul>
    );
  }
  const Cmp = kind === 'LINE' ? LineChart : BarChart;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <Cmp data={rows}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="name" tick={AXIS} axisLine={{ stroke: GRID }} tickLine={false} /><YAxis tick={AXIS} tickFormatter={fmtVal} width={56} axisLine={false} tickLine={false} />
        <Tooltip formatter={fmtVal} />{series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12 }} />}
        {series.map((s, i) => kind === 'LINE'
          ? <Line key={s} type="monotone" dataKey={s} stroke={PALETTE[i % PALETTE.length]} dot={false} strokeWidth={2} />
          : <Bar key={s} dataKey={s} fill={PALETTE[i % PALETTE.length]} stackId={series.length > 1 ? 'a' : undefined} radius={[2, 2, 0, 0]} />)}
      </Cmp>
    </ResponsiveContainer>
  );
}
