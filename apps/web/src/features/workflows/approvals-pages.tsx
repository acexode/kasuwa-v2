'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, CheckIcon, Field, Input, NumberInput, PlusIcon, Select, Sheet, Textarea, cn } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '@/features/settings/chrome';
import { useData, type Member, type Role } from '@/features/settings/security/use-s1';
import { TokenChip } from '@/features/settings/ws-ui';
import { Pill, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useWfMutation, useWfQuery, wfApi, type ApprovalItem, type ApprovalProcess, type ApproverRef, type ApprovalStepDef } from './api';

export { ApprovalsInboxPage } from './approvals-inbox';

/* ---------- process builder ---------- */

const blankStep = (n: number): ApprovalStepDef => ({ id: `step_${n}`, approvers: [{ type: 'user', id: '' }], mode: 'any', order: 'parallel' });
const APPROVER_TYPES = ['user', 'role', 'manager', 'queue'] as const;

export function ApprovalProcessBuilder({ initial, onSaved }: { initial?: ApprovalProcess; onSaved?: (p: ApprovalProcess) => void }) {
  const t = useTranslations('approvals');
  const [p, setP] = useState<Omit<ApprovalProcess, 'id'> & { id?: string }>(initial ?? { object: 'opportunity', name: '', steps: [blankStep(1)] });
  const save = useWfMutation(() => wfApi.saveApprovalProcess(p), [['approval-processes']]);
  const tn = useTranslations('w20b');
  const members = useData<Member[]>('/members/admin');
  const roles = useData<Role[]>('/roles');
  const teams = useData<{ id: string; name: string }[]>('/teams');
  const objects = useData<{ apiName: string; labelSingular: string; isActive: boolean }[]>('/metadata/objects');
  const idOptions = (type: ApproverRef['type']) => type === 'user' ? (members.data ?? []).filter((m) => m.status === 'active').map((m) => ({ value: m.userId, label: m.name || m.email }))
    : type === 'role' ? (roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))
    : (teams.data ?? []).map((x) => ({ value: x.id, label: x.name }));
  const patchStep = (i: number, s: Partial<ApprovalStepDef>) => setP({ ...p, steps: p.steps.map((x, j) => (j === i ? { ...x, ...s } : x)) });

  return (
    <div className="flex max-w-2xl flex-col gap-4" data-testid="approval-builder">
      <Field label={t('builder.name')}>{(id) => <Input id={id} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />}</Field>
      <Field label={t('builder.object')}>{(id) => <Select id={id} value={p.object} placeholder={tn('approvals.pickObject')} options={(objects.data ?? []).filter((o) => o.isActive).map((o) => ({ value: o.apiName, label: o.labelSingular }))} onValueChange={(v) => setP({ ...p, object: v })} />}</Field>
      <Field label={t('builder.entryCriteria')} hint={t('builder.entryHint')}>
        {(id) => <Textarea id={id} className="font-mono" rows={3} defaultValue={p.entryCriteria ? JSON.stringify(p.entryCriteria, null, 2) : ''} onBlur={(e) => { try { setP({ ...p, entryCriteria: e.target.value.trim() ? JSON.parse(e.target.value) : undefined }); } catch { notify.error(t('builder.invalidJson')); } }} />}
      </Field>
      {p.steps.map((s, i) => (
        <fieldset key={s.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-medium">{t('builder.step', { n: i + 1 })}</legend>
          {s.approvers.map((a, ai) => (
            <div key={ai} className="flex items-end gap-2">
              <Field label={t('builder.approverType')} className="w-36">
                {(id) => <Select id={id} value={a.type} onValueChange={(v) => patchStep(i, { approvers: s.approvers.map((x, k) => (k === ai ? { ...x, type: v as ApprovalStepDef['approvers'][number]['type'], id: '' } : x)) })} options={APPROVER_TYPES.map((v) => ({ value: v, label: t(`builder.types.${v}`) }))} />}
              </Field>
              {a.type !== 'manager' && (
                <Field label={t('builder.approverId')} className="flex-1">
                  {(id) => <Select id={id} value={a.id ?? ''} placeholder={tn('approvals.pickApprover')} options={idOptions(a.type)} onValueChange={(v) => patchStep(i, { approvers: s.approvers.map((x, k) => (k === ai ? { ...x, id: v } : x)) })} />}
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
        <Button disabled={!p.name.trim() || !p.object || p.steps.some((st) => st.approvers.some((a) => a.type !== 'manager' && !a.id)) || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: (saved) => { notify.success(t('builder.saved')); onSaved?.(saved); }, onError: (e) => notify.error(e) })}>{t('builder.save')}</Button>
      </div>
    </div>
  );
}

/* ---------- the settings page ---------- */

type Cond = { field: string; op: string; value: string };

/** Flattens a filter into "field op value" lines. Anything nested deeper than one AND is shown as one raw line. */
export function describeFilter(f: unknown): Cond[] {
  if (!f || typeof f !== 'object') return [];
  const out: Cond[] = [];
  for (const [key, val] of Object.entries(f as Record<string, unknown>)) {
    if (key === 'and' && Array.isArray(val)) { out.push(...val.flatMap((x) => describeFilter(x))); continue; }
    if (key === 'and' || key === 'or' || key === 'not' || Array.isArray(val) || !val || typeof val !== 'object') { out.push({ field: key, op: '', value: JSON.stringify(val) }); continue; }
    for (const [op, v] of Object.entries(val as Record<string, unknown>)) out.push({ field: key, op, value: typeof v === 'object' ? JSON.stringify(v) : String(v) });
  }
  return out;
}

const panel = 'flex min-w-0 flex-col gap-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]';

export function ApprovalProcessesPage() {
  const t = useTranslations('approvals');
  const tn = useTranslations('w20b');
  const list = useWfQuery(['approval-processes'], wfApi.approvalProcesses);
  const inbox = useWfQuery(['approval-inbox'], wfApi.inbox);
  const members = useData<Member[]>('/members/admin');
  const roles = useData<Role[]>('/roles');
  const confirm = useConfirm();
  const remove = useWfMutation((id: string) => wfApi.deleteApprovalProcess(id), [['approval-processes']]);
  const [editing, setEditing] = useState<ApprovalProcess | 'new' | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const processes = list.data ?? [];
  const current = processes.find((p) => p.id === picked) ?? processes[0];
  const waiting = (inbox.data ?? []).filter((i) => current && i.processName === current.name);
  const who = (a: ApproverRef): string => {
    if (a.type === 'manager') return tn('approvals.owner');
    if (a.type === 'user') { const m = (members.data ?? []).find((x) => x.id === a.id || x.userId === a.id); return m ? m.name || m.email : a.id ?? ''; }
    if (a.type === 'role') return roles.data?.find((r) => r.id === a.id)?.label ?? a.id ?? '';
    return a.id ?? '';
  };
  const conds = describeFilter(current?.entryCriteria);
  const initialsOf = (n?: string) => (n ?? '?').split(/\s+/).map((p) => Array.from(p)[0]).slice(0, 2).join('').toUpperCase();

  return (
    <SettingsPage
      wide
      title={tn('approvals.title')}
      description={tn('approvals.description')}
      actions={<button type="button" className={`${relPrimary} !h-10 !rounded-control !px-4`} onClick={() => setEditing('new')}><PlusIcon size={14} aria-hidden />{tn('approvals.new')}</button>}
    >
      <div className="flex gap-6 max-lg:flex-col">
        <nav aria-label={tn('approvals.title')} className="flex w-[320px] shrink-0 flex-col gap-3 max-lg:w-full">
          {processes.map((p) => {
            const on = current?.id === p.id;
            return (
              <button key={p.id} type="button" aria-current={on ? 'true' : undefined} onClick={() => setPicked(p.id)}
                className={cn('flex flex-col gap-1 rounded-card bg-surface px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken')}>
                <span className="text-[14px] font-semibold">{p.name}</span>
                <span className="text-[12px] text-slate">{p.object} · {t('builder.stepCount', { n: p.steps.length })}</span>
              </button>
            );
          })}
          {list.data && processes.length === 0 && <p className="m-0 text-[14px] text-slate">{t('builder.empty')}</p>}
        </nav>

        {current ? (
          <div className="flex min-w-0 flex-1 flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="m-0 flex-1 text-[24px] font-semibold tracking-[-0.02em]">{current.name}</h2>
              <button type="button" className={relBtn} onClick={() => setEditing(current)}>{tn('approvals.edit')}</button>
              <button type="button" className={relBtn} disabled={remove.isPending} onClick={async () => { if (await confirm({ title: tn('approvals.deleteTitle', { name: current.name }), description: tn('approvals.deleteBody'), confirmLabel: tn('approvals.delete'), danger: true })) remove.mutate(current.id, { onSuccess: () => setPicked(null), onError: (e) => notify.error(e) }); }}>{tn('approvals.delete')}</button>
            </div>

            <section className={panel}>
              <div className="flex flex-col gap-0.5"><h3 className="m-0 text-[18px] font-semibold">{tn('approvals.start')}</h3><span className="text-[13px] text-slate">{tn('approvals.startHelp', { object: current.object })}</span></div>
              {conds.length ? conds.map((c, i) => (
                <div key={i} className="rounded-menu bg-surface-sunken px-4 py-3 text-[14px]"><b className="font-semibold">{c.field}</b> <span className="text-slate-strong">{c.op ? tn(`approvals.ops.${c.op}`) : ''}</span> <b className="font-semibold">{c.value}</b></div>
              )) : <p className="m-0 text-[14px] text-slate">{tn('approvals.startAll')}</p>}
              <p className="m-0 text-[13px] text-slate">{tn('approvals.locked')}</p>
            </section>

            <section className={panel}>
              <div className="flex flex-col gap-0.5"><h3 className="m-0 text-[18px] font-semibold">{tn('approvals.who')}</h3><span className="text-[13px] text-slate">{tn('approvals.whoHelp')}</span></div>
              <ol className="m-0 flex list-none flex-col gap-3 p-0">
                {current.steps.map((s: ApprovalStepDef, i) => (
                  <li key={s.id} className="flex items-start gap-3">
                    <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-jade text-[13px] font-semibold text-white">{i + 1}</span>
                    <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-card bg-surface p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]">
                      <div className="flex flex-wrap gap-2">{s.approvers.map((a, k) => <TokenChip key={k}>{who(a)}</TokenChip>)}</div>
                      <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-slate-strong">
                        <span>{s.mode === 'all' ? tn('approvals.everyone') : tn('approvals.anyOne')}{s.order === 'serial' ? ` · ${tn('approvals.inOrder')}` : ''}</span>
                        {s.escalateAfterHours ? <span>{s.escalateTo ? tn('approvals.escalateTo', { h: s.escalateAfterHours, who: who(s.escalateTo) }) : tn('approvals.escalate', { h: s.escalateAfterHours })}</span> : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="m-0 flex items-center gap-3 text-[14px]"><span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-jade-tint text-jade-text"><CheckIcon size={14} /></span>{tn('approvals.approved')}</p>
            </section>

            <section className={panel}>
              <div className="flex flex-col gap-0.5"><h3 className="m-0 text-[18px] font-semibold">{tn('approvals.waiting')}</h3><span className="text-[13px] text-slate">{tn('approvals.waitingHelp', { count: waiting.length })}</span></div>
              {waiting.length === 0 ? <p className="m-0 text-[14px] text-slate">{tn('approvals.waitingNone')}</p> : (
                <ul className="m-0 flex list-none flex-col p-0">
                  {waiting.map((w: ApprovalItem) => (
                    <li key={w.id} className="flex items-center gap-3 border-t border-divider py-3 first:border-t-0">
                      <span aria-hidden className="inline-flex size-8 flex-none items-center justify-center rounded-full bg-seg-track text-[11px] font-semibold text-slate-strong">{initialsOf(w.submitterName)}</span>
                      <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-medium">{w.recordLabel ?? w.recordId}</span><span className="text-[12px] text-slate">{tn('approvals.stepOf', { n: w.stepIndex + 1 })}{w.submitterName ? ` · ${w.submitterName}` : ''}</span></span>
                      <Pill tone="champagne">{tn('approvals.waitingPill')}</Pill>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>

      <Sheet open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} title={editing === 'new' || editing === null ? t('builder.new') : editing.name}>
        {editing ? <ApprovalProcessBuilder key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? undefined : editing} onSaved={() => setEditing(null)} /> : null}
      </Sheet>
    </SettingsPage>
  );
}
