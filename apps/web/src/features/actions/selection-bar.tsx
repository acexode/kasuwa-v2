'use client';

import { CloseIcon } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import type { ActionDef } from './use-record-actions';

export type SelectionBarProps = {
  count: number;
  actions: (Omit<ActionDef, 'id'> & { id: string })[];
  onClear: () => void;
  /** Offer "select all N matching" when the loaded page is a subset. */
  selectAllCount?: number;
  onSelectAll?: () => void;
};

/** Dark bar between the filter row and the table while rows are selected (record-index design). */
export function SelectionBar({ count, actions, onClear, selectAllCount, onSelectAll }: SelectionBarProps) {
  const t = useTranslations('actions');
  if (count < 1) return null;
  return (
    <div
      className="flex min-h-12 flex-wrap items-center gap-2 rounded-[12px] bg-rail py-0 pr-2 pl-4 text-base text-rail-text-strong shadow-[0_0_0_1px_var(--k-rail-kbd-ring),0_8px_24px_rgb(11_15_23/0.18)]"
      role="toolbar" aria-label={t('bulkActions')}
    >
      <span className="font-semibold tabular-nums">{t('selected', { count })}</span>
      {onSelectAll && selectAllCount ? (
        <button type="button" className="mx-2 font-semibold text-toast-action hover:underline" onClick={onSelectAll}>{t('selectAllMatching', { count: selectAllCount })}</button>
      ) : null}
      <span aria-hidden className="h-6 w-px bg-rail-kbd-ring" />
      {actions.map((a) => {
        const I = a.icon;
        return (
          <button
            key={a.id} type="button" onClick={() => void a.run()}
            className={`inline-flex h-9 items-center gap-1.5 rounded-[8px] px-3 text-base font-medium whitespace-nowrap hover:bg-rail-active-bg ${a.danger ? 'text-status-critical' : 'text-rail-text-strong'}`}
          >
            <I size={16} strokeWidth={2} aria-hidden className={a.danger ? undefined : 'text-rail-text'} />
            {a.label}
          </button>
        );
      })}
      <span className="flex-1" />
      <button type="button" aria-label={t('clearSelection')} title={t('clearSelection')} className="flex size-9 items-center justify-center rounded-[8px] text-rail-text hover:bg-rail-active-bg" onClick={onClear}>
        <CloseIcon size={16} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}
