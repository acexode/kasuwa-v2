'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, EmptyState, Field, Input, NumberInput, Select, Skeleton, Textarea } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi, type ApprovalItem, type ApprovalProcess, type ApprovalStepDef } from './api';

/* ---------- my approvals inbox ---------- */

export function ApprovalsInboxPage() {
  const t = useTranslations('approvals');
  const inbox = useWfQuery(['inbox'], wfApi.inbox);
  const [active, setActive] = useState<{ item: ApprovalItem; decision: 'approve' | 'reject' } | null>(null);
  const [comment, setComment] = useState('');
  const decide = useWfMutation((a: { id: string; decision: 'approve' | 'reject'; comment: string }) => wfApi.decide(a.id, a.decision, a.comment), [['inbox']]);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-lg font-semibold">{t('inbox.title')}</h1>
      {inbox.isLoading && <Skeleton className="h-24 w-full" />}
      {inbox.isError && <Banner tone="danger">{t('errors.load')}</Banner>}
      {inbox.data?.length === 0 && <EmptyState title={t('inbox.empty')} />}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {inbox.data?.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex-1">
              <div className="font-medium">{i.recordLabel ?? i.recordId}</div>
              <div className="text-sm text-fg-muted">{i.processName}{i.submitterName ? ` · ${t('inbox.from', { name: i.submitterName })}` : ''}</div>
            </div>
            <Button size="sm" variant="secondary" onClick={() => { setComment(''); setActive({ item: i, decision: 'reject' }); }}>{t('reject')}</Button>
            <Button size="sm" onClick={() => { setComment(''); setActive({ item: i, decision: 'approve' }); }}>{t('approve')}</Button>
          </li>
        ))}
      </ul>
      <Dialog
        open={!!active}
        onOpenChange={(o) => !o && setActive(null)}
        title={active ? t(active.decision === 'approve' ? 'approveTitle' : 'rejectTitle') : ''}
        footer={
          <Button
            variant={active?.decision === 'reject' ? 'danger' : 'primary'}
            disabled={decide.isPending || (active?.decision === 'reject' && !comment.trim())}
            onClick={() => active && decide.mutate({ id: active.item.id, decision: active.decision, comment }, { onSuccess: () => { setActive(null); notify.success(t('done')); } })}
          >
            {active ? t(active.decision) : ''}
          </Button>
        }
      >
        <Field label={t('comment')} hint={active?.decision === 'reject' ? t('commentRequired') : undefined}>{(id) => <Textarea id={id} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
      </Dialog>
    </div>
  );
}

/* ---------- process builder ---------- */

const blankStep = (n: number): ApprovalStepDef => ({ id: `step_${n}`, approvers: [{ type: 'user', id: '' }], mode: 'any', order: 'parallel' });
const APPROVER_TYPES = ['user', 'role', 'manager', 'queue'] as const;

export function ApprovalProcessBuilder({ initial, onSaved }: { initial?: ApprovalProcess; onSaved?: (p: ApprovalProcess) => void }) {
  const t = useTranslations('approvals');
  const [p, setP] = useState<Omit<ApprovalProcess, 'id'> & { id?: string }>(initial ?? { object: 'opportunity', name: '', steps: [blankStep(1)] });
  const save = useWfMutation(() => wfApi.saveApprovalProcess(p), [['approval-processes']]);
  const patchStep = (i: number, s: Partial<ApprovalStepDef>) => setP({ ...p, steps: p.steps.map((x, j) => (j === i ? { ...x, ...s } : x)) });

  return (
    <div className="flex max-w-2xl flex-col gap-4" data-testid="approval-builder">
      <Field label={t('builder.name')}>{(id) => <Input id={id} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />}</Field>
      <Field label={t('builder.object')}>{(id) => <Input id={id} value={p.object} onChange={(e) => setP({ ...p, object: e.target.value })} />}</Field>
      <Field label={t('builder.entryCriteria')} hint={t('builder.entryHint')}>
        {(id) => <Textarea id={id} className="font-mono" rows={3} defaultValue={p.entryCriteria ? JSON.stringify(p.entryCriteria, null, 2) : ''} onBlur={(e) => { try { setP({ ...p, entryCriteria: e.target.value.trim() ? JSON.parse(e.target.value) : undefined }); } catch { notify.error(t('builder.invalidJson')); } }} />}
      </Field>
      {p.steps.map((s, i) => (
        <fieldset key={s.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-medium">{t('builder.step', { n: i + 1 })}</legend>
          {s.approvers.map((a, ai) => (
            <div key={ai} className="flex items-end gap-2">
              <Field label={t('builder.approverType')} className="w-36">
                {(id) => <Select id={id} value={a.type} onValueChange={(v) => patchStep(i, { approvers: s.approvers.map((x, k) => (k === ai ? { ...x, type: v as ApprovalStepDef['approvers'][number]['type'] } : x)) })} options={APPROVER_TYPES.map((v) => ({ value: v, label: t(`builder.types.${v}`) }))} />}
              </Field>
              {a.type !== 'manager' && (
                <Field label={t('builder.approverId')} className="flex-1">
                  {(id) => <Input id={id} value={a.id ?? ''} onChange={(e) => patchStep(i, { approvers: s.approvers.map((x, k) => (k === ai ? { ...x, id: e.target.value } : x)) })} />}
                </Field>
              )}
            </div>
          ))}
          <Button size="sm" variant="ghost" onClick={() => patchStep(i, { approvers: [...s.approvers, { type: 'user', id: '' }] })}>{t('builder.addApprover')}</Button>
          <div className="flex gap-3">
            <Field label={t('builder.mode')} className="w-40">{(id) => <Select id={id} value={s.mode} onValueChange={(v) => patchStep(i, { mode: v as 'any' | 'all' })} options={[{ value: 'any', label: t('builder.any') }, { value: 'all', label: t('builder.all') }]} />}</Field>
            <Field label={t('builder.order')} className="w-40">{(id) => <Select id={id} value={s.order} onValueChange={(v) => patchStep(i, { order: v as 'parallel' | 'serial' })} options={[{ value: 'parallel', label: t('builder.parallel') }, { value: 'serial', label: t('builder.serial') }]} />}</Field>
            <Field label={t('builder.escalateAfter')} className="w-40">{(id) => <NumberInput id={id} min={0} value={s.escalateAfterHours ?? null} onValueChange={(n) => patchStep(i, { escalateAfterHours: n || undefined })} />}</Field>
          </div>
          {p.steps.length > 1 && <Button size="sm" variant="ghost" onClick={() => setP({ ...p, steps: p.steps.filter((_, j) => j !== i) })}>{t('builder.removeStep')}</Button>}
        </fieldset>
      ))}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setP({ ...p, steps: [...p.steps, blankStep(p.steps.length + 1)] })}>{t('builder.addStep')}</Button>
        <Button disabled={!p.name.trim() || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: (saved) => { notify.success(t('builder.saved')); onSaved?.(saved); } })}>{t('builder.save')}</Button>
      </div>
    </div>
  );
}

export function ApprovalProcessesPage() {
  const t = useTranslations('approvals');
  const list = useWfQuery(['approval-processes'], wfApi.approvalProcesses);
  const [editing, setEditing] = useState<ApprovalProcess | 'new' | null>(null);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t('builder.title')}</h1>
        <Button onClick={() => setEditing('new')}>{t('builder.new')}</Button>
      </div>
      {editing ? (
        <ApprovalProcessBuilder key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? undefined : editing} onSaved={() => setEditing(null)} />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {list.data?.map((p) => (
            <li key={p.id}><button className="flex w-full justify-between px-4 py-3 text-left hover:bg-surface-hover" onClick={() => setEditing(p)}><span className="font-medium">{p.name}</span><span className="text-sm text-fg-muted">{p.object} · {t('builder.stepCount', { n: p.steps.length })}</span></button></li>
          ))}
          {list.data?.length === 0 && <EmptyState title={t('builder.empty')} />}
        </ul>
      )}
    </div>
  );
}
