'use client';

import { useFormat } from '@/lib/preferences';
import type { ChartResult } from '@/features/views/data';

export function KpiValue({ res }: { res: ChartResult }) {
  const fmt = useFormat();
  const v = res.points[0]?.value ?? null;
  const text = v === null ? '–' : res.meta.valueType === 'CURRENCY' ? fmt.money({ amountMinor: String(Math.round(v)), currencyCode: fmt.currency }) : res.meta.valueType === 'PERCENT' ? `${fmt.number(v, { maximumFractionDigits: 1 })}%` : fmt.number(v, { maximumFractionDigits: 2 });
  return <div className="flex h-full items-center justify-center text-3xl font-semibold" data-testid="kpi">{text}</div>;
}
