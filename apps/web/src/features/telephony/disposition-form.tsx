'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Banner, Field, Input, cn, SkeletonRows } from '@kasuwa/ui';
import { fieldErrors, post, useAct, useGet } from './hooks';
import type { DispositionNode } from './types';

export type FlatNode = DispositionNode & { path: string };

/** Depth-first list of every node with its breadcrumb label ("Sale > Upsell"). */
export function flatten(nodes: DispositionNode[], prefix = ''): FlatNode[] {
  return nodes.flatMap((n) => {
    const path = prefix ? `${prefix} › ${n.label}` : n.label;
    return [{ ...n, path }, ...flatten(n.children, path)];
  });
}

const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate';
const m = (s: number) => `${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, '0')}`;

/** Wrap-up clock: counts down to the target, turns champagne at 15s left and counts up in red once over. */
function WrapClock({ target }: { target: number }) {
  const t = useTranslations('telephony.disposition');
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const left = target - elapsed;
  return (
    <div className="flex items-baseline gap-2.5" role="timer">
      <span className={eyebrow}>{t('wrapLabel')}</span>
      <span className={cn('font-mono text-[20px] font-semibold tabular-nums', left < 0 ? 'text-status-critical-text' : left <= 15 ? 'text-champagne-text' : 'text-ink')}>{left < 0 ? `+${m(left)}` : m(left)}</span>
      <span className="text-[12.5px] text-slate">{left < 0 ? t('over') : t('leftOfTarget', { target: m(target) })}</span>
    </div>
  );
}

export function DispositionForm({ callId, onSaved }: { callId: string; onSaved?: () => void }) {
  const t = useTranslations('telephony.disposition');
  const tree = useGet<{ tree: { nodes: DispositionNode[] } | null }>(`/dispositions/calls/${callId}`);
  const [code, setCode] = useState('');
  const [notes, setNotes] = useState('');
  const [callbackAt, setCallbackAt] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const nodes = flatten(tree.data?.tree?.nodes ?? []);
  const node = nodes.find((n) => n.code === code);
  const save = useAct(
    () => post(`/dispositions/calls/${callId}/record`, { code, notes: notes || undefined, fields, callbackAt: node?.callback && callbackAt ? new Date(callbackAt).toISOString() : undefined }),
    { success: t('saved'), onDone: () => { setErrors({}); onSaved?.(); } },
  );
  const submit = () => save.mutate(undefined, { onError: (e) => setErrors(fieldErrors(e)) });
  if (tree.isLoading) return <SkeletonRows count={3} />;
  if (!tree.data?.tree) return <Banner tone="info">{t('noTree')}</Banner>;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (code) submit(); }}>
      <WrapClock target={node?.wrapupSeconds ?? 60} />
      <section className="flex flex-col gap-1.5">
        <div className="flex items-baseline gap-2"><span className={eyebrow}>{t('outcome')}</span><span className="text-[12px] text-slate">{t('required')}</span></div>
        <div role="radiogroup" aria-label={t('outcome')} className="flex flex-col gap-1">
          {nodes.map((n) => {
            const on = n.code === code;
            const parts = n.path.split(' › ');
            return (
              <button
                key={n.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setCode(n.code)}
                className={cn('flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px]', on ? 'bg-jade-tint shadow-[inset_0_0_0_1px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken')}
              >
                <span className="font-medium">{n.label}</span>
                {parts.length > 1 && <span className="ml-auto truncate text-[12px] text-slate">{parts.slice(0, -1).join(' › ')}</span>}
              </button>
            );
          })}
        </div>
        {errors.code && <p role="alert" className="m-0 text-[12px] text-status-critical-text">{errors.code}</p>}
      </section>
      {node?.requiredFields.filter((f) => f !== 'notes').map((f) => (
        <Field key={f} label={f} error={errors[f]}>{(id) => <Input id={id} value={fields[f] ?? ''} onChange={(e) => setFields({ ...fields, [f]: e.target.value })} />}</Field>
      ))}
      <section className="flex flex-col gap-1.5">
        <span className={eyebrow}>{t('summary')}</span>
        <textarea aria-label={t('notes')} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} className="rounded-[8px] bg-transparent px-2.5 py-2 text-[13.5px] leading-[1.5] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]" />
        {errors.notes && <p role="alert" className="m-0 text-[12px] text-status-critical-text">{errors.notes}</p>}
      </section>
      {node?.callback && (
        <section className="flex flex-col gap-1.5">
          <span className={eyebrow}>{t('followUp')}</span>
          <Field label={t('callbackAt')} error={errors.callbackAt}>{(id) => <Input id={id} type="datetime-local" value={callbackAt} onChange={(e) => setCallbackAt(e.target.value)} />}</Field>
        </section>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={!code || save.isPending} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-jade px-3 text-[13.5px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:opacity-60">{t('done')}<span className="font-mono text-[11px] font-medium opacity-70">D</span></button>
      </div>
    </form>
  );
}
