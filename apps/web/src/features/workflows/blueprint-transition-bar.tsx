'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Checkbox, Dialog, Field, Input } from '@kasuwa/ui';
import { api, ApiError, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useWfQuery, wfApi, type MissingRequirement, type TransitionOption } from './api';

export type BlueprintTransitionBarProps = {
  object: string;
  recordId: string;
  /** The gated select field, e.g. "stage". */
  field: string;
  /** Option value -> label, from field metadata. Falls back to the raw value. */
  optionLabels?: Record<string, string>;
  /** Called after the stage changed so the record page can refetch. */
  onChanged?: () => void;
};

/**
 * Record-page component: shows ONLY the valid next stages for the record. Clicking one either moves
 * the record or opens a dialog collecting whatever is missing (fields, checklist ticks).
 * Mount in the record header: <BlueprintTransitionBar object="opportunity" recordId={id} field="stage" onChanged={refetch} />
 */
export function BlueprintTransitionBar({ object, recordId, field, optionLabels = {}, onChanged }: BlueprintTransitionBarProps) {
  const t = useTranslations('blueprint');
  const qc = useQueryClient();
  const opts = useWfQuery(['transitions', object, recordId, field], () => wfApi.recordTransitions(object, recordId, field));
  const [chosen, setChosen] = useState<TransitionOption | null>(null);
  const label = (v: string) => optionLabels[v] ?? v;

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: qk(getTenant(), 'wf', 'transitions', object, recordId, field) });
    await qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object, recordId) });
    onChanged?.();
  };

  if (opts.isLoading || !opts.data || opts.data.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('bar.label')}>
      {opts.data.map((o) => (
        <Button
          key={o.transition.id}
          size="sm"
          variant={o.allowed ? 'primary' : 'secondary'}
          onClick={async () => {
            if (o.allowed) {
              try {
                await api.patch(`/records/${object}/${recordId}`, { [field]: o.transition.toOption });
                notify.success(t('bar.moved', { stage: label(o.transition.toOption) }));
                await refresh();
              } catch (e) { notify.error(e instanceof ApiError ? (e.detail ?? e.title) : t('bar.failed')); await refresh(); }
            } else setChosen(o);
          }}
        >
          {label(o.transition.toOption)}
          {!o.allowed && <span className="sr-only"> {t('bar.needsInfo')}</span>}
        </Button>
      ))}
      {chosen && <TransitionDialog key={chosen.transition.id} option={chosen} object={object} recordId={recordId} field={field} label={label} onClose={() => setChosen(null)} onDone={async () => { setChosen(null); await refresh(); }} />}
    </div>
  );
}

function TransitionDialog({ option, object, recordId, field, label, onClose, onDone }: { option: TransitionOption; object: string; recordId: string; field: string; label: (v: string) => string; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useTranslations('blueprint');
  const { transition: tr, missing } = option;
  const [values, setValues] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const fieldMissing = missing.filter((m): m is Extract<MissingRequirement, { kind: 'field' }> => m.kind === 'field');
  const checklistMissing = missing.filter((m): m is Extract<MissingRequirement, { kind: 'checklist' }> => m.kind === 'checklist');
  // Attachments, approvals and conditions cannot be satisfied inside the dialog.
  const blockers = missing.filter((m) => m.kind === 'attachments' || m.kind === 'approval' || m.kind === 'condition' || m.kind === 'role');
  const ready = blockers.length === 0 && fieldMissing.every((m) => (values[m.field] ?? '').trim()) && checklistMissing.every((m) => ticked.has(m.itemId));

  const submit = async () => {
    setBusy(true);
    setErrors([]);
    try {
      for (const id of ticked) await wfApi.tickChecklist(object, recordId, tr.id, id, true);
      const patch: Record<string, unknown> = { [field]: tr.toOption };
      for (const m of fieldMissing) patch[m.field] = values[m.field];
      await api.patch(`/records/${object}/${recordId}`, patch);
      notify.success(t('bar.moved', { stage: label(tr.toOption) }));
      await onDone();
    } catch (e) {
      setErrors(e instanceof ApiError ? (e.errors.length ? e.errors.map((x) => x.message) : [e.detail ?? e.title]) : [t('bar.failed')]);
    } finally { setBusy(false); }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('dialog.title', { stage: label(tr.toOption) })}
      description={t('dialog.description')}
      footer={<Button disabled={!ready || busy} onClick={submit}>{t('dialog.move')}</Button>}
    >
      <div className="flex flex-col gap-3">
        {errors.map((e) => <Banner key={e} tone="danger">{e}</Banner>)}
        {fieldMissing.map((m) => (
          <Field key={m.field} label={m.field}>{(id) => <Input id={id} value={values[m.field] ?? ''} onChange={(e) => setValues({ ...values, [m.field]: e.target.value })} />}</Field>
        ))}
        {checklistMissing.map((m) => (
          <Checkbox key={m.itemId} label={m.label} checked={ticked.has(m.itemId)} onCheckedChange={(c) => setTicked((s) => { const n = new Set(s); if (c === true) n.add(m.itemId); else n.delete(m.itemId); return n; })} />
        ))}
        {blockers.map((m) => (
          <Banner key={m.kind} tone="warning">
            {m.kind === 'attachments' ? t('dialog.attachments', { needed: m.needed, have: m.have }) : m.kind === 'approval' ? t('dialog.approval') : m.kind === 'role' ? t('dialog.role') : t('dialog.condition')}
          </Banner>
        ))}
      </div>
    </Dialog>
  );
}
