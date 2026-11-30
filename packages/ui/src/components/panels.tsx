'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export type ResizablePanelsProps = {
  panels: ReactNode[];
  direction?: 'horizontal' | 'vertical';
  /** Percentages summing to 100; defaults to equal. */
  defaultSizes?: number[];
  /** Minimum percentage per panel. */
  minSize?: number;
  className?: string;
  handleLabel?: string;
};

/** N panels separated by draggable, keyboard-operable (arrow keys) handles. */
export function ResizablePanels({ panels, direction = 'horizontal', defaultSizes, minSize = 10, className, handleLabel = 'Resize' }: ResizablePanelsProps) {
  const [sizes, setSizes] = useState(() => defaultSizes ?? panels.map(() => 100 / panels.length));
  const ref = useRef<HTMLDivElement>(null);
  const horizontal = direction === 'horizontal';

  const shift = (i: number, delta: number) =>
    setSizes((s) => {
      const a = s[i]!;
      const b = s[i + 1]!;
      const d = Math.max(minSize - a, Math.min(b - minSize, delta));
      const next = [...s];
      next[i] = a + d;
      next[i + 1] = b - d;
      return next;
    });

  const onPointerDown = (i: number) => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = ref.current;
    if (!el) return;
    const total = horizontal ? el.clientWidth : el.clientHeight;
    let last = horizontal ? e.clientX : e.clientY;
    const move = (ev: globalThis.PointerEvent) => {
      const cur = horizontal ? ev.clientX : ev.clientY;
      if (total > 0) shift(i, ((cur - last) / total) * 100);
      last = cur;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKey = (i: number) => (e: KeyboardEvent) => {
    const dec = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const inc = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (e.key === dec || e.key === inc) {
      e.preventDefault();
      shift(i, e.key === inc ? 2 : -2);
    }
  };

  return (
    <div ref={ref} className={cn('flex size-full', horizontal ? 'flex-row' : 'flex-col', className)}>
      {panels.map((p, i) => (
        <div key={i} className="contents">
          <div style={{ flexBasis: `${sizes[i]}%` }} className="min-h-0 min-w-0 grow-0 overflow-auto">
            {p}
          </div>
          {i < panels.length - 1 && (
            <div
              role="separator"
              tabIndex={0}
              aria-label={handleLabel}
              aria-orientation={horizontal ? 'vertical' : 'horizontal'}
              aria-valuenow={Math.round(sizes[i]!)}
              aria-valuemin={minSize}
              aria-valuemax={100 - minSize}
              onPointerDown={onPointerDown(i)}
              onKeyDown={onKey(i)}
              className={cn('shrink-0 bg-border hover:bg-primary focus-visible:bg-primary', horizontal ? 'w-[5px] cursor-col-resize px-[2px] bg-clip-content' : 'h-[5px] cursor-row-resize py-[2px] bg-clip-content')}
            />
          )}
        </div>
      ))}
    </div>
  );
}
