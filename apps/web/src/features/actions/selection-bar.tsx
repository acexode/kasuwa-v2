'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@kasuwa/ui';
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
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary-subtle px-3 py-1.5" role="toolbar" aria-label={t('bulkActions')}>
      <strong>{t('selected', { count })}</strong>
      {onSelectAll && selectAllCount ? (
        <Button size="sm" variant="ghost" onClick={onSelectAll}>{t('selectAllMatching', { count: selectAllCount })}</Button>
      ) : null}
      {actions.map((a) => {
        const I = a.icon;
        return (
          <Button key={a.id} size="sm" variant={a.danger ? 'danger' : 'secondary'} leftIcon={<I size={14} />} onClick={() => void a.run()}>
            {a.label}
          </Button>
        );
      })}
      <Button size="sm" variant="ghost" leftIcon={<X size={14} />} onClick={onClear}>{t('clearSelection')}</Button>
    </div>
  );
}
