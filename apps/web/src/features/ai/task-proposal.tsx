'use client';

import { useTranslations } from 'next-intl';
import { AddTaskIcon } from '@kasuwa/ui';
import { RecordChip } from '@/features/fields/chips';

export type TaskRow = { title: string; dueAt?: string; target?: { object: string; id: string } };

const asRow = (v: unknown): TaskRow | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as { title?: unknown; dueAt?: unknown; target?: { object?: unknown; id?: unknown } };
  if (typeof o.title !== 'string' || !o.title) return null;
  const target = o.target && typeof o.target.object === 'string' && typeof o.target.id === 'string' ? { object: o.target.object, id: o.target.id } : undefined;
  return { title: o.title, dueAt: typeof o.dueAt === 'string' ? o.dueAt : undefined, target };
};

/** The tasks a create-task tool call (single, or a batch under `tasks`/`items`) would make, or null when the call is something else. */
export function taskRows(name: string, args: Record<string, unknown>): TaskRow[] | null {
  const list = Array.isArray(args.tasks) ? args.tasks : Array.isArray(args.items) ? args.items : null;
  if (list && /task/i.test(name)) {
    const rows = list.map(asRow);
    return rows.length && rows.every(Boolean) ? (rows as TaskRow[]) : null;
  }
  if (name === 'create_task') { const r = asRow(args); return r ? [r] : null; }
  return null;
}

const day = (iso: string, locale: string) => { const d = new Date(iso); return Number.isNaN(+d) ? iso : d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }); };

/** "Create N tasks": what will be made, one row per task, and the confirmation bar. Nothing is saved until the person confirms. */
export function TaskProposal({ rows, busy, locale, onCancel, onEdit, onConfirm }: { rows: TaskRow[]; busy: boolean; locale: string; onCancel: () => void; onEdit: () => void; onConfirm: () => void }) {
  const t = useTranslations('ai');
  const ghost = 'h-[30px] rounded-lg px-2.5 text-[13px] font-medium text-slate-strong hover:bg-seg-track disabled:opacity-50';
  return (
    <div className="flex flex-col overflow-hidden rounded-[12px] bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]" data-testid="tool-create_task">
      <div className="flex items-center gap-2 border-b border-divider px-3 py-2.5">
        <AddTaskIcon size={15} strokeWidth={1.8} />
        <span className="text-[13.5px] font-semibold">{t('createTasksTitle', { count: rows.length })}</span>
      </div>
      <ul className="flex flex-col">
        {rows.map((r, i) => (
          <li key={i} className="grid grid-cols-[14px_minmax(0,1fr)] gap-2 border-b border-surface bg-jade-tint px-2.5 py-2 shadow-[inset_2px_0_0_var(--k-jade)]">
            <span className="font-mono font-semibold text-jade-text">+</span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-[13.5px] font-semibold">{r.title}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-slate-strong">
                {r.dueAt && <span>{day(r.dueAt, locale)}</span>}
                {r.target && <RecordChip object={r.target.object} id={r.target.id} />}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 border-t border-divider bg-surface-sunken px-3 py-2">
        <span className="text-xs whitespace-nowrap text-slate">{t('unsaved')}</span>
        <span className="flex-1" />
        <button type="button" disabled={busy} onClick={onCancel} className={ghost}>{t('cancelAction')}</button>
        <button type="button" disabled={busy} onClick={onEdit} className={ghost}>{t('edit')}</button>
        <button type="button" disabled={busy} onClick={onConfirm} className="inline-flex h-[30px] items-center rounded-[10px] bg-ink px-3 text-[13.5px] font-semibold whitespace-nowrap text-fg-on-primary disabled:opacity-50">{t('createTasksButton', { count: rows.length })}</button>
      </div>
    </div>
  );
}
