'use client';

import { userNumberFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { BoardIcon, ChevronDownIcon, DropdownMenu, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { Filter, FieldMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { compactMoney } from '@/features/fields/field-display';
import { useMembers } from '@/features/activities/api';
import { sales, type Pipeline } from '@/features/sales/api';
import { idxChip } from './index-ui';
import type { ColumnTotals } from './data';
import { flatConditions } from './filter-builder';
import { newId, toFilter, type Condition } from './model';

// ---- data ----

export function usePipelines() {
  return useQuery({ queryKey: qk(getTenant(), 'sales', 'pipelines'), staleTime: 60_000, queryFn: () => sales.pipelines() });
}

type FxRow = { date: string; base: string; quote: string; rate: number; source: string };

/** Latest rate for 1 USD in the workspace currency (e.g. 1540 NGN), or null when none is stored. */
export function useUsdRate(quote: string, enabled: boolean) {
  return useQuery({
    queryKey: qk(getTenant(), 'fx', 'USD', quote),
    enabled: enabled && quote !== 'USD',
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await api.get<{ data: FxRow[] }>('/fx/rates', { query: { base: 'USD', quote } });
      return [...r.data].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
    },
  });
}

// ---- pure helpers (exported for tests) ----

export type StageInfo = { value: string; probability: number; won: boolean; lost: boolean };

/** Open pipeline, weighted pipeline, won total and open-deal count from per-stage totals (amounts in minor units). */
export function dealSummary(totals: ColumnTotals | undefined, stages: StageInfo[]): { open: number; weighted: number; won: number; openCount: number } {
  let open = 0, weighted = 0, won = 0, openCount = 0;
  for (const s of stages) {
    const t = totals?.get(s.value);
    if (!t) continue;
    if (s.won) won += t.total ?? 0;
    else if (!s.lost) {
      open += t.total ?? 0;
      weighted += ((t.total ?? 0) * s.probability) / 100;
      openCount += t.count;
    }
  }
  return { open, weighted, won, openCount };
}

/** The pipeline a filter pins the board to, if any (a flat `pipelineId in [id]` condition). */
export function pinnedPipeline(f: Filter | undefined): string | null {
  const c = flatConditions(f)?.find((x) => x.field === 'pipelineId');
  return c && Array.isArray(c.value) && c.value.length === 1 ? String(c.value[0]) : c && typeof c.value === 'string' && c.value ? c.value : null;
}

/** The same filter with the pipeline pinned to `id` (or released when null); every other condition is kept. */
export function withPipeline(f: Filter | undefined, id: string | null): Filter {
  const rest = (flatConditions(f) ?? []).filter((c) => c.field !== 'pipelineId');
  const next: Condition[] = id ? [...rest, { kind: 'cond', id: newId(), field: 'pipelineId', op: 'in', value: [id] }] : rest;
  return toFilter({ kind: 'group', id: 'r', op: 'and', children: next });
}

/** Members whose avatar is on the owner row, and the filter after toggling one. */
export function ownerSelection(f: Filter | undefined, field: string): string[] {
  const c = flatConditions(f)?.find((x) => x.field === field);
  return c && Array.isArray(c.value) ? c.value.map(String) : [];
}
export function withOwners(f: Filter | undefined, field: string, ids: string[]): Filter {
  const rest = (flatConditions(f) ?? []).filter((c) => c.field !== field);
  const next: Condition[] = ids.length ? [...rest, { kind: 'cond', id: newId(), field, op: 'in', value: ids }] : rest;
  return toFilter({ kind: 'group', id: 'r', op: 'and', children: next });
}

// ---- UI ----

/** "Sahel B2B ▾": pins the board to one pipeline (or all of them). */
export function PipelineChip({ filter, onChange }: { filter: Filter; onChange: (f: Filter) => void }) {
  const t = useTranslations('views');
  const pipelines = usePipelines();
  const list = (pipelines.data ?? []).filter((p) => p.isActive);
  const pinned = pinnedPipeline(filter);
  const current: Pipeline | undefined = list.find((p) => p.id === pinned) ?? (!pinned && list.length === 1 ? list[0] : undefined);
  if (!list.length) return null;
  return (
    <DropdownMenu
      items={[
        { label: `${t('allPipelines')}${!pinned ? ' ✓' : ''}`, onSelect: () => onChange(withPipeline(filter, null)) },
        ...list.map((p) => ({ label: `${p.name}${p.id === pinned ? ' ✓' : ''}`, onSelect: () => onChange(withPipeline(filter, p.id)) })),
      ]}
      trigger={
        <button type="button" data-testid="pipeline-chip" aria-label={t('pipeline')} className={idxChip}>
          <BoardIcon size={14} strokeWidth={2} aria-hidden className="shrink-0" />
          <span className="max-w-56 truncate">{current?.name ?? t('allPipelines')}</span>
          <ChevronDownIcon size={12} strokeWidth={2.2} aria-hidden className="shrink-0" />
        </button>
      }
    />
  );
}

/** "Open pipeline ₦186.3m · Weighted ₦98.5m · Won ₦92.4m · 12 open deals" (+ the FX line when US$ is on). */
export function DealSummary({ totals, stages, fx, showUsd }: { totals: ColumnTotals | undefined; stages: StageInfo[]; fx?: { rate: number; source: string; date: string } | null; showUsd?: boolean }) {
  const t = useTranslations('views');
  const fmt = useFormat();
  const s = useMemo(() => dealSummary(totals, stages), [totals, stages]);
  if (!totals) return <div className="h-5" aria-hidden />;
  const noRate = showUsd && !fx;
  const money = (n: number) => compactMoney({ amountMinor: String(Math.round(n)), currencyCode: fmt.currency }, fmt.money);
  const b = 'font-semibold text-ink';
  return (
    <p className="m-0 text-base text-slate tabular-nums" data-testid="deal-summary">
      {t('openPipeline')} <span className={b}>{money(s.open)}</span> · {t('weightedLabel')} <span className={b}>{money(s.weighted)}</span> · {t('wonLabel')} <span className={b}>{money(s.won)}</span> · {t('openDeals', { count: s.openCount })}
      {noRate && <> · {t('usdNoRate')}</>}
      {fx && <> · {t('usdRate', { rate: userNumberFormat('en').format(fx.rate), symbol: money(0).replace(/[\d.,\s]/g, ''), source: fx.source })}</>}
    </p>
  );
}

/** The "Show US$" switch (28 x 16 track, 12px knob). */
export function UsdSwitch({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const t = useTranslations('views');
  return (
    <button
      type="button" role="switch" aria-checked={on} disabled={disabled} title={disabled ? t('usdNoRate') : undefined} data-testid="usd-switch"
      onClick={() => onChange(!on)}
      className="inline-flex h-8 shrink-0 items-center gap-2 rounded-[8px] bg-transparent pr-3 pl-2 text-[13px] font-medium text-slate-strong outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"
    >
      <span className={cn('relative h-4 w-7 rounded-full transition-colors', on ? 'bg-jade' : 'bg-ring-control')}>
        <span className={cn('absolute top-0.5 size-3 rounded-full bg-white', on ? 'right-0.5' : 'left-0.5')} />
      </span>
      {t('showUsd')}
    </button>
  );
}

/** "Owner" + overlapping 28px discs: click one to show only that person's deals. */
export function OwnerRow({ field, filter, onChange }: { field: FieldMetadata | undefined; filter: Filter; onChange: (f: Filter) => void }) {
  const members = useMembers();
  if (!field) return null;
  const list = (members.data ?? []).slice(0, 5);
  const picked = ownerSelection(filter, field.apiName);
  if (!list.length) return null;
  const ini = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();
  return (
    <div className="flex items-center gap-3" role="group" aria-label={field.label}>
      <span className="text-[13px] text-slate">{field.label}</span>
      <span className="flex">
        {list.map((m, i) => {
          const on = picked.includes(m.id);
          return (
            <button
              key={m.id} type="button" aria-pressed={on} title={m.name} aria-label={m.name}
              onClick={() => onChange(withOwners(filter, field.apiName, on ? picked.filter((x) => x !== m.id) : [...picked, m.id]))}
              className={cn('rounded-full shadow-[0_0_0_2px_var(--k-canvas)] outline-none focus-visible:ring-2 focus-visible:ring-focus', i > 0 && '-ml-1')}
            >
              <span className={cn('flex size-7 items-center justify-center rounded-full text-sm font-semibold', on ? 'bg-jade text-fg-on-primary' : 'bg-divider text-slate-strong')}>{ini(m.name)}</span>
            </button>
          );
        })}
      </span>
    </div>
  );
}
