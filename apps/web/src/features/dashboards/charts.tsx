'use client';

import { useTranslations } from 'next-intl';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import type { ChartResult } from '@/features/views/data';

// Series colours come from design tokens (CSS variables) so charts follow the theme.
const PALETTE = ['var(--k-chart-1, #3b82f6)', 'var(--k-chart-2, #10b981)', 'var(--k-chart-3, #f59e0b)', 'var(--k-chart-4, #ef4444)', 'var(--k-chart-5, #8b5cf6)', 'var(--k-chart-6, #14b8a6)'];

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

export function KpiValue({ res }: { res: ChartResult }) {
  const fmt = useFormat();
  const v = res.points[0]?.value ?? null;
  const text = v === null ? '–' : res.meta.valueType === 'CURRENCY' ? fmt.money({ amountMinor: String(Math.round(v)), currencyCode: fmt.currency }) : res.meta.valueType === 'PERCENT' ? `${fmt.number(v, { maximumFractionDigits: 1 })}%` : fmt.number(v, { maximumFractionDigits: 2 });
  return <div className="flex h-full items-center justify-center text-3xl font-semibold" data-testid="kpi">{text}</div>;
}

export function Chart({ kind, res }: { kind: ChartKind; res: ChartResult }) {
  const t = useTranslations('dashboards');
  const fmt = useFormat();
  const rows = toRows(res, true);
  if (!rows.length) return <EmptyState title={t('noData')} />;
  const fmtVal = (v: unknown) => (typeof v === 'number' ? fmt.number(v, { maximumFractionDigits: 2 }) : String(v ?? ''));
  const series = res.seriesKeys.length ? res.seriesKeys : ['value'];

  if (kind === 'PIE') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={rows} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%">{rows.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie>
          <Tooltip formatter={fmtVal} /><Legend />
        </PieChart>
      </ResponsiveContainer>
    );
  }
  if (kind === 'FUNNEL') {
    const max = Math.max(...rows.map((r) => Number(r.value ?? 0)), 1);
    return (
      <ul className="flex h-full flex-col justify-center gap-1.5" aria-label={t('funnel')}>
        {rows.map((r, i) => (
          <li key={String(r.name)} className="flex items-center gap-2 text-sm">
            <span className="w-28 shrink-0 truncate text-right">{String(r.name)}</span>
            <div className="h-6 rounded" style={{ width: `${Math.max(4, (Number(r.value ?? 0) / max) * 100)}%`, background: PALETTE[i % PALETTE.length] }} />
            <span className="font-medium">{fmtVal(r.value)}</span>
          </li>
        ))}
      </ul>
    );
  }
  const Cmp = kind === 'LINE' ? LineChart : BarChart;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <Cmp data={rows}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="name" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 12 }} tickFormatter={fmtVal} width={56} />
        <Tooltip formatter={fmtVal} />{series.length > 1 && <Legend />}
        {series.map((s, i) => kind === 'LINE'
          ? <Line key={s} type="monotone" dataKey={s} stroke={PALETTE[i % PALETTE.length]} dot={false} strokeWidth={2} />
          : <Bar key={s} dataKey={s} fill={PALETTE[i % PALETTE.length]} stackId={series.length > 1 ? 'a' : undefined} radius={[3, 3, 0, 0]} />)}
      </Cmp>
    </ResponsiveContainer>
  );
}
