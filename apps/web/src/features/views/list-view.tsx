'use client';

import { useVirtualizer } from '@tanstack/react-virtual';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { Checkbox, EmptyState } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { renderValue } from '@/features/objects/render-value';

export type ListViewProps = {
  rows: RecordRow[];
  titleField?: FieldMetadata;
  subFields: FieldMetadata[];
  selection: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  onOpenRecord: (row: RecordRow) => void;
  onEndReached?: () => void;
};

/** Compact, touch-friendly rows (title + up to three secondary values). Virtualised for long lists. */
export function ListView({ rows, titleField, subFields, selection, onToggle, onOpenRecord, onEndReached }: ListViewProps) {
  const t = useTranslations('views');
  const ref = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => ref.current, estimateSize: () => 64, overscan: 8 });
  // Money or a number leads the row at the right, as on the mobile list design.
  const amount = subFields.find((f) => f.type === 'CURRENCY');
  const rest = amount ? subFields.filter((f) => f !== amount) : subFields;
  if (!rows.length) return <EmptyState title={t('empty')} description={t('emptyHint')} />;
  return (
    <div
      ref={ref}
      className="min-h-0 flex-1 overflow-auto"
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 400) onEndReached?.();
      }}
    >
      <ul role="list" aria-label={t('records')} style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((vi) => {
          const r = rows[vi.index]!;
          return (
            <li key={r.id} className="absolute inset-x-0 flex items-center gap-3 border-b border-divider px-4" style={{ top: 0, height: vi.size, transform: `translateY(${vi.start}px)` }}>
              <Checkbox className={selection.size === 0 ? 'max-md:hidden' : undefined} aria-label={t('selectRow')} checked={selection.has(r.id)} onCheckedChange={(c) => onToggle(r.id, c === true)} />
              <button type="button" data-record-id={r.id} className="min-w-0 flex-1 text-left" onClick={() => onOpenRecord(r)}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-md font-semibold">{titleField ? renderValue(titleField, r[titleField.apiName]) : r.id}</span>
                  {amount && <span className="shrink-0 text-md font-semibold tabular-nums">{renderValue(amount, r[amount.apiName])}</span>}
                </div>
                <div className="flex items-center gap-1.5 truncate text-sm text-fg-muted">
                  {rest.slice(0, 3).map((f, i) => <span key={f.id} className="flex min-w-0 items-center gap-1.5">{i > 0 && <span aria-hidden>·</span>}<span className="truncate">{renderValue(f, r[f.apiName])}</span></span>)}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
