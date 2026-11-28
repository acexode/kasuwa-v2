'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ChartBarIcon, ChartFunnelIcon, ChartLineIcon, ChartMapIcon, ChartStackedBarIcon, ChartTableIcon, CloseIcon, FilterIcon, GridIcon, NoteBoxIcon, type IconComponent } from '@kasuwa/ui';

export type FilterChipData = { id: string; field: string; condition: Record<string, unknown>; label?: string };

const OPS: Record<string, string> = { eq: 'is', ne: 'is not', in: 'is in', nin: 'is not in', gt: 'is above', gte: 'is at least', lt: 'is below', lte: 'is at most', contains: 'contains', between: 'is between' };
const valueText = (v: unknown): string => (Array.isArray(v) ? v.map(valueText).join(', ') : v && typeof v === 'object' ? Object.values(v).map(valueText).join(' – ') : String(v ?? ''));

/** One active dashboard filter as the designs draw it: field, operator, bold value, and a remove button. */
export function FilterChips({ filters, onRemove, trailing }: { filters: FilterChipData[]; onRemove: (id: string) => void; trailing?: ReactNode }) {
  const t = useTranslations('dashboards');
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-6 pb-3.5 max-sm:px-4" data-testid="dash-filters">
      <FilterIcon size={15} strokeWidth={1.8} className="mr-1 text-slate-strong" />
      {filters.map((f) => {
        const [op, val] = Object.entries(f.condition)[0] ?? ['eq', ''];
        const name = f.label ?? f.field;
        return (
          <span key={f.id} className="inline-flex h-[30px] items-stretch rounded-[8px] border border-ring-control bg-surface text-[13.5px] whitespace-nowrap">
            <span className="inline-flex items-center gap-[5px] pr-1 pl-2.5"><span className="text-slate-strong">{name}</span><span className="text-slate">{OPS[op] ?? op}</span><span className="font-semibold text-ink">{valueText(val)}</span></span>
            <button type="button" aria-label={t('removeFilter', { name })} onClick={() => onRemove(f.id)} className="flex w-[26px] items-center justify-center text-slate hover:text-ink"><CloseIcon size={12} strokeWidth={2.4} /></button>
          </span>
        );
      })}
      {trailing}
    </div>
  );
}

const PALETTE_TYPES: { type: string; icon?: IconComponent; glyph?: string }[] = [
  { type: 'KPI', glyph: '12' }, { type: 'BAR', icon: ChartBarIcon }, { type: 'LINE', icon: ChartLineIcon }, { type: 'PIE', icon: ChartStackedBarIcon }, { type: 'FUNNEL', icon: ChartFunnelIcon },
  { type: 'TABLE', icon: ChartTableIcon }, { type: 'HEATMAP', icon: ChartMapIcon }, { type: 'COHORT', icon: GridIcon }, { type: 'GAUGE', glyph: '%' }, { type: 'RICH_TEXT', icon: NoteBoxIcon },
];

/** Edit mode: the widget types that can be added, with what each shows. */
export function AddWidgetPanel({ onAdd, selected }: { onAdd: (type: string) => void; selected?: string }) {
  const t = useTranslations('dashboards');
  return (
    <aside className="flex w-[336px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-ring bg-surface px-5 py-[18px]" aria-label={t('addPanel.title')}>
      <span className="text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{t('addPanel.title')}</span>
      <p className="text-[13px] text-slate-strong">{t('addPanel.hint')}</p>
      <ul className="flex flex-col gap-2">
        {PALETTE_TYPES.map(({ type, icon: Ico, glyph }) => (
          <li key={type}>
            <button type="button" onClick={() => onAdd(type)} className="grid w-full grid-cols-[34px_minmax(0,1fr)] items-center gap-3 rounded-[10px] bg-surface px-2.5 py-2 text-left shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken">
              <span className="flex size-[34px] items-center justify-center rounded-[8px] bg-surface-sunken text-[13px] font-semibold text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{Ico ? <Ico size={17} strokeWidth={1.8} /> : glyph}</span>
              <span className="flex flex-col"><span className="text-[14px] font-semibold">{t(`widget.${type}`)}</span><span className="text-[12.5px] text-slate">{t(`addPanel.desc.${type}`)}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {selected && <p className="border-t border-divider pt-3 text-[13px] text-slate-strong"><span className="mb-1 block text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{t('addPanel.selected', { name: selected })}</span>{t('addPanel.selectedHint')}</p>}
    </aside>
  );
}
