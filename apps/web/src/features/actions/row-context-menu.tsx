'use client';

import { ExternalLink, PanelRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { cn, type MenuItem } from '@kasuwa/ui';

/** DataGrid rows carry aria-rowindex = index + 2 (header is row 1). Returns the data index, or null. */
export function rowIndexFromTarget(target: EventTarget | null): number | null {
  const row = (target as HTMLElement | null)?.closest?.('[role="row"][aria-rowindex]');
  if (!row) return null;
  const n = Number(row.getAttribute('aria-rowindex')) - 2;
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export type RowContextMenuProps = {
  enabled: boolean;
  rowIds: string[];
  selection: ReadonlySet<string>;
  /** Right-clicking an unselected row selects just that row so the shared actions target it. */
  onSelectOnly: (id: string) => void;
  items: MenuItem[];
  onOpen: (id: string) => void;
  onOpenFull: (id: string) => void;
  children: ReactNode;
  className?: string;
};

/** Right-click menu for grid rows. Actions come from `useRecordActions` so it matches the action bar. */
export function RowContextMenu({ enabled, rowIds, selection, onSelectOnly, items, onOpen, onOpenFull, children, className }: RowContextMenuProps) {
  const t = useTranslations('actions');
  const [at, setAt] = useState<{ x: number; y: number; id: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof globalThis.MouseEvent && ref.current?.contains(e.target as Node)) return;
      setAt(null);
    };
    window.addEventListener('mousedown', off);
    window.addEventListener('keydown', off);
    window.addEventListener('scroll', off, true);
    return () => {
      window.removeEventListener('mousedown', off);
      window.removeEventListener('keydown', off);
      window.removeEventListener('scroll', off, true);
    };
  }, [at]);

  const onContextMenu = (e: MouseEvent) => {
    if (!enabled) return;
    const i = rowIndexFromTarget(e.target);
    const id = i === null ? undefined : rowIds[i];
    if (!id) return;
    e.preventDefault();
    if (!selection.has(id)) onSelectOnly(id);
    setAt({ x: e.clientX, y: e.clientY, id });
  };

  const run = (fn: () => void) => () => {
    setAt(null);
    fn();
  };
  const entry = 'flex h-7 w-full cursor-default items-center gap-2 rounded px-2 text-left text-base outline-none hover:bg-surface-active focus-visible:bg-surface-active';

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)} onContextMenu={onContextMenu}>
      {children}
      {at && (
        <div
          ref={ref}
          role="menu"
          aria-label={t('rowMenu')}
          style={{ left: Math.min(at.x, window.innerWidth - 220), top: Math.min(at.y, window.innerHeight - 40 - items.length * 28) }}
          className="fixed z-popover min-w-48 rounded-md border border-border bg-surface p-1 shadow-md"
        >
          <button type="button" role="menuitem" className={entry} onClick={run(() => onOpen(at.id))}><PanelRight size={14} aria-hidden />{t('open')}</button>
          <button type="button" role="menuitem" className={entry} onClick={run(() => onOpenFull(at.id))}><ExternalLink size={14} aria-hidden />{t('openFullPage')}</button>
          {items.length > 0 && <div role="separator" className="my-1 h-px bg-border" />}
          {items.map((it, i) =>
            it.type === 'separator' || it.type === 'label' || it.children ? null : (
              <button key={i} type="button" role="menuitem" disabled={it.disabled} className={cn(entry, it.danger && 'text-danger')} onClick={run(() => it.onSelect?.())}>
                {it.icon}
                {it.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
