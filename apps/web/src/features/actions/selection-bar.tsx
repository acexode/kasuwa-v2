'use client';

import { CloseIcon } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import type { ActionDef } from './use-record-actions';

export type SelectionBarProps = {
  count: number;
  actions: ActionDef[];
  onClear: () => void;
  /** Offer "select all N matching" when the loaded page is a subset. */
  selectAllCount?: number;
  onSelectAll?: () => void;
};

/** Bar shown above the grid while rows are selected. */
export function SelectionBar({ count, actions, onClear, selectAllCount, onSelectAll }: SelectionBarProps) {
  const t = useTranslations('actions');
  if (count < 1) return null;
  return (
    <div
      className="fixed bottom-7 left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center gap-0.5 rounded-menu bg-rail px-1.5 py-1 pl-3.5 text-rail-text shadow-[0_0_0_1px_var(--color-rail-border),var(--shadow-overlay)] max-md:bottom-20"
      role="toolbar" aria-label={t('bulkActions')}
    >
      <strong className="text-base font-semibold text-rail-text-strong tabular-nums">{t('selected', { count })}</strong>
      {onSelectAll && selectAllCount ? (
        <button type="button" className="mx-2 text-sm font-medium text-jade-glow hover:underline" onClick={onSelectAll}>{t('selectAllMatching', { count: selectAllCount })}</button>
      ) : null}
      <span aria-hidden className="mx-1 h-5 w-px bg-rail-border" />
      {actions.map((a) => {
        const I = a.icon;
        return (
          <button
            key={a.id} type="button" onClick={() => void a.run()}
            className={`inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-base font-medium whitespace-nowrap hover:bg-rail-active-bg ${a.danger ? 'text-status-critical' : 'text-rail-text-strong'}`}
          >
            <I size={14} aria-hidden />
            {a.label}
          </button>
        );
      })}
      <button type="button" aria-label={t('clearSelection')} title={t('clearSelection')} className="flex size-8 items-center justify-center rounded-control text-rail-text hover:bg-rail-active-bg" onClick={onClear}>
        <CloseIcon size={14} aria-hidden />
      </button>
    </div>
  );
}
