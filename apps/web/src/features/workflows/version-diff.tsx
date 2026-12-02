'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Dialog, Select, cn } from '@kasuwa/ui';
import type { WorkflowStep, WorkflowVersion } from './api';
import { toDef } from './def';
import { typeLabel } from './labels';
import { diffDefs, showValue, type FieldChange, type StepDiff, type StepStatus } from './version-diff-model';

const BADGE: Record<StepStatus, string> = {
  added: 'bg-tag-jade text-tag-jade-fg',
  removed: 'bg-status-critical-tint text-status-critical-text',
  changed: 'bg-tag-champagne text-tag-champagne-fg',
  same: 'bg-tag-stone text-tag-stone-fg',
};

const FIELD_LABEL: Record<string, string> = { name: 'name', type: 'type', next: 'next', ifTrue: 'ifTrue', ifFalse: 'ifFalse', body: 'body', retries: 'retries', continueOnFailure: 'continueOnFailure' };

function FieldRows({ changes, side }: { changes: FieldChange[]; side: 'before' | 'after' }) {
  const t = useTranslations('workflows.diff');
  if (!changes.length) return null;
  return (
    <dl className="m-0 mt-2 flex flex-col gap-1 text-[12.5px]">
      {changes.map((c) => {
        const top = c.path.split('.')[0]!;
        const label = FIELD_LABEL[c.path] ? t(`fields.${FIELD_LABEL[c.path]}` as 'fields.name') : top === 'settings' ? c.path.slice('settings.'.length) : c.path;
        const v = c[side];
        return (
          <div key={c.path} className="flex gap-2">
            <dt className="w-[110px] flex-none truncate text-slate" title={label}>{label}</dt>
            <dd className={cn('m-0 min-w-0 flex-1 break-words font-mono', v === undefined ? 'text-slate' : side === 'before' ? 'text-status-critical-text' : 'text-jade-text')}>{showValue(v)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function StepCell({ step, diff, side }: { step?: WorkflowStep; diff: StepDiff; side: 'before' | 'after' }) {
  const t = useTranslations('workflows');
  const tt = useTranslations('workflows.diff');
  if (!step) return <div className="rounded-nav bg-surface-sunken p-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring)]" aria-hidden>—</div>;
  const faded = diff.status === 'same';
  return (
    <div className={cn('rounded-nav p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]', diff.status === 'added' && 'bg-jade-tint', diff.status === 'removed' && 'bg-status-critical-tint', faded && 'opacity-70')}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{step.name || typeLabel(t, step.type)}</span>
        {side === 'after' || diff.status === 'removed' ? <span className={cn('inline-flex h-[20px] items-center rounded-[3px] px-1.5 text-[12px] font-semibold', BADGE[diff.status])}>{tt(`status.${diff.status}`)}</span> : null}
      </div>
      <span className="text-[12.5px] text-slate">{typeLabel(t, step.type)}</span>
      {diff.status === 'changed' && <FieldRows changes={diff.changes} side={side} />}
    </div>
  );
}

/** Two versions of one workflow side by side: the older on the left, the newer on the right, changed steps spelled out field by field. */
export function VersionDiffDialog({ open, onOpenChange, versions, currentId }: { open: boolean; onOpenChange: (o: boolean) => void; versions: WorkflowVersion[]; currentId: string }) {
  const t = useTranslations('workflows.diff');
  const ordered = useMemo(() => [...versions].sort((a, b) => a.version - b.version), [versions]);
  const currentIdx = Math.max(0, ordered.findIndex((v) => v.id === currentId));
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const from = ordered.find((v) => v.id === fromId) ?? ordered[Math.max(0, currentIdx - 1)] ?? ordered[0];
  const to = ordered.find((v) => v.id === toId) ?? ordered[currentIdx] ?? ordered[ordered.length - 1];
  const diff = useMemo(() => (from && to ? diffDefs(toDef(from), toDef(to)) : null), [from, to]);
  const options = ordered.map((v) => ({ value: v.id, label: `v${v.version} · ${v.status.toLowerCase()}` }));
  const nothing = !!diff && diff.summary.added + diff.summary.removed + diff.summary.changed === 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('title')} description={t('description')} size="lg">
      {from && to && diff ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            <label className="flex flex-col gap-1 text-[13px] font-medium">{t('older')}<Select value={from.id} options={options} onValueChange={setFromId} /></label>
            <label className="flex flex-col gap-1 text-[13px] font-medium">{t('newer')}<Select value={to.id} options={options} onValueChange={setToId} /></label>
          </div>
          <p role="status" className="m-0 text-[13px] text-slate">
            {from.id === to.id ? t('samePick') : nothing ? t('identical') : t('summary', { added: diff.summary.added, removed: diff.summary.removed, changed: diff.summary.changed })}
          </p>
          {from.id !== to.id && (
            <div className="flex flex-col gap-2" data-testid="version-diff">
              {diff.trigger.length > 0 && (
                <div className="grid grid-cols-2 gap-4">
                  {(['before', 'after'] as const).map((side) => (
                    <div key={side} className="rounded-nav p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
                      <span className="flex items-center gap-2 text-[14px] font-semibold">{t('trigger')}{side === 'after' && <span className={cn('inline-flex h-[20px] items-center rounded-[3px] px-1.5 text-[12px] font-semibold', BADGE.changed)}>{t('status.changed')}</span>}</span>
                      <FieldRows changes={diff.trigger} side={side} />
                    </div>
                  ))}
                </div>
              )}
              {diff.steps.map((d) => (
                <div key={d.id} className="grid grid-cols-2 gap-4" data-testid={`diff-step-${d.id}`} data-status={d.status}>
                  <StepCell step={d.before} diff={d} side="before" />
                  <StepCell step={d.after} diff={d} side="after" />
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="m-0 text-[14px] text-slate">{t('needTwo')}</p>
      )}
    </Dialog>
  );
}
