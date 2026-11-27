'use client';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@kasuwa/ui';

/** Empty activity view: a neutral 48px tile, one bold line, one helpful sentence, at most one action. */
export function ActivityEmpty({ icon: Icon, title, hint, action, onAction }: { icon: LucideIcon; title: string; hint?: ReactNode; action?: string; onAction?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center" data-testid="activity-empty">
      <span className="grid size-12 place-items-center rounded-card bg-surface-sunken text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Icon size={20} aria-hidden /></span>
      <p className="text-base font-semibold text-ink">{title}</p>
      {hint && <p className="max-w-sm text-sm text-slate">{hint}</p>}
      {action && onAction && <Button size="sm" variant="secondary" onClick={onAction}>{action}</Button>}
    </div>
  );
}
