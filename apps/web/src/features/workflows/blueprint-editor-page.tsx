'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApprovalsIcon, Checkbox, CheckIcon, CloseIcon, DropdownMenu, NumberInput, OpportunitiesIcon, PlusIcon, Select, SparklesIcon, Switch, cn } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useObjectMeta } from '@/features/objects/use-object';
import { AsideCard } from '@/features/settings/you-ui';
import { SaveBar } from '@/features/settings/chrome';
import { requirableFields } from '@/features/sales/stage-draft';
import { useData, type Role } from '@/features/settings/security/use-s1';
import { useWfMutation, useWfQuery, wfApi, type Requirements, type TransitionDef } from './api';

export type Stage = { value: string; label: string; color?: string };
export type DraftTransition = { fromOption: string | null; toOption: string; requirements: Requirements };
const emptyReq = (): Requirements => ({ requiredFields: [], requiredAttachments: 0, checklist: [] });
const ANY = '__any__';

export type CellState = 'self' | 'open' | 'blocked' | 'allowed' | 'fields' | 'approval';

/** Which def answers a move: the exact one, else a "from any stage" one. -1 when none. */
export function defIndex(rows: DraftTransition[], from: string, to: string): number {
  const exact = rows.findIndex((r) => r.fromOption === from && r.toOption === to);
  return exact >= 0 ? exact : rows.findIndex((r) => r.fromOption === null && r.toOption === to);
}

/**
 * The matrix cell for a move. A field with no transitions at all is not gated, so every move is open;
 * once one exists, a move without a def is blocked.
 */
export function cellState(rows: DraftTransition[], from: string, to: string): CellState {
  if (from === to) return 'self';
  if (rows.length === 0) return 'open';
  const i = defIndex(rows, from, to);
  if (i < 0) return 'blocked';
  const r = rows[i]!.requirements;
  if (r.approvalProcessId) return 'approval';
  if (r.requiredFields.length || r.checklist.length || r.requiredAttachments > 0 || r.condition) return 'fields';
  return 'allowed';
}

/** Every move between distinct stages, each with no extra rules: what "open" means once it has to be written down. */
export function openMoves(stages: Stage[]): DraftTransition[] {
  return stages.flatMap((a) => stages.filter((b) => b.value !== a.value).map((b) => ({ fromOption: a.value, toOption: b.value, requirements: emptyReq() })));
}

const CELL: Record<Exclude<CellState, 'self'>, string> = {
  open: 'bg-surface text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]',
  blocked: 'bg-surface text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]',
  allowed: 'bg-jade-tint text-jade-text',
  fields: 'bg-champagne-tint text-champagne-text',
  approval: 'bg-tag-blue text-tag-blue-fg',
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex flex-col gap-2"><span className="text-[14px] font-semibold">{title}</span>{children}</div>;
}

function Chip({ label, onRemove, removeLabel }: { label: string; onRemove: () => void; removeLabel: string }) {
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-seg-track pl-3 pr-2 text-[13px] font-medium">
      {label}
      <button type="button" aria-label={removeLabel} onClick={onRemove} className="flex size-5 items-center justify-center rounded-full text-slate hover:text-ink"><CloseIcon size={10} /></button>
    </span>
  );
}

function AddChecklist({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('');
  const commit = () => { const x = v.trim(); if (x) { onAdd(x); setV(''); } };
  return <input aria-label={placeholder} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} className="h-9 rounded-[8px] bg-transparent px-3 text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:text-slate focus:shadow-[inset_0_0_0_2px_var(--k-focus)]" />;
}

export function BlueprintEditor({ object, field, stages, toolbar }: { object: string; field: string; stages: Stage[]; toolbar?: ReactNode }) {
  const t = useTranslations('dataSettings.blueprints');
  const { tenant } = useParams<{ tenant: string }>();
  const defs = useWfQuery(['blueprint', object, field], () => wfApi.transitionDefs(object, field));
  const processes = useWfQuery(['approval-processes'], wfApi.approvalProcesses);
  const meta = useObjectMeta(object);
  const roles = useData<Role[]>('/roles');
  const [rows, setRows] = useState<DraftTransition[]>([]);
  const [saved, setSaved] = useState<DraftTransition[]>([]);
  const [sel, setSel] = useState<{ from: string; to: string } | null>(null);
  const save = useWfMutation(() => wfApi.saveTransitions(object, field, rows), [['blueprint', object, field]]);

  useEffect(() => {
    if (!defs.data) return;
    const next = defs.data.map((d: TransitionDef) => ({ fromOption: d.fromOption, toOption: d.toOption, requirements: { ...emptyReq(), ...d.requirements } }));
    setRows(next);
    setSaved(next);
  }, [defs.data]);

  const label = (v: string) => stages.find((s) => s.value === v)?.label ?? v;
  const fields = useMemo(() => requirableFields(meta.data?.fields ?? []).filter((f) => f.apiName !== field), [meta.data, field]);
  const fieldLabel = (api: string) => fields.find((f) => f.apiName === api)?.label ?? api;
  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);
  const idx = sel ? defIndex(rows, sel.from, sel.to) : -1;
  const cur = idx >= 0 ? rows[idx] : undefined;
  const state = sel ? cellState(rows, sel.from, sel.to) : 'self';
  const allowed = state !== 'blocked' && state !== 'self';
  const fromAny = !!cur && cur.fromOption === null;

  const edit = (p: (r: Requirements) => Requirements) => {
    if (!sel) return;
    if (idx >= 0) setRows(rows.map((r, j) => (j === idx ? { ...r, requirements: p(r.requirements) } : r)));
    else setRows([...(rows.length ? rows : []), { fromOption: sel.from, toOption: sel.to, requirements: p(emptyReq()) }]);
  };
  const toggleAllowed = (on: boolean) => {
    if (!sel) return;
    if (on) {
      if (idx < 0) setRows([...rows, { fromOption: sel.from, toOption: sel.to, requirements: emptyReq() }]);
      return;
    }
    // Turning a move off from an open field first writes every other move down, then drops this one.
    const base = rows.length === 0 ? openMoves(stages) : rows;
    setRows(base.filter((r, j) => !(rows.length === 0 ? r.fromOption === sel.from && r.toOption === sel.to : j === idx)));
  };
  const addMove = (from: string, to: string) => setRows([...rows, { fromOption: from, toOption: to, requirements: emptyReq() }]);
  void addMove;

  const addable = fields.filter((f) => !cur?.requirements.requiredFields.includes(f.apiName));
  const r = cur?.requirements ?? emptyReq();
  const proc = r.approvalProcessId ? processes.data?.find((p) => p.id === r.approvalProcessId) : undefined;
  const legend: [string, string][] = [['allowed', t('legend.allowed')], ['fields', t('legend.fields')], ['approval', t('legend.approval')], ['blocked', t('legend.blocked')]];

  const cellLabel = (s: CellState) => (s === 'allowed' ? t('cell.allowed') : s === 'fields' ? t('cell.fields') : s === 'approval' ? t('cell.approval') : s === 'open' ? t('cell.allowed') : '');

  return (
    <div className="flex flex-col gap-5" data-testid="blueprint-editor">
      <div className="flex flex-wrap items-center gap-3">
        {toolbar}
        <span className="min-w-0 flex-1 text-[13px] text-slate">{t('applies')}</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_296px] items-start gap-6 max-xl:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex flex-col gap-0.5">
              <h2 className="m-0 text-[16px] font-semibold">{t('matrix.title')}</h2>
              <p className="m-0 text-[13px] text-slate">{t('matrix.hint')}</p>
            </div>
            {rows.length === 0 && !defs.isLoading ? <p role="status" className="m-0 rounded-[8px] bg-surface-sunken px-4 py-3 text-[13px] text-slate-strong">{t('matrix.open')}</p> : null}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-separate border-spacing-1.5 text-[13px]" aria-label={t('matrix.title')}>
                <thead>
                  <tr>
                    <th scope="col" className="w-[120px] text-left text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('matrix.fromTo')}</th>
                    {stages.map((s) => <th key={s.value} scope="col" className="text-center text-[12px] font-medium text-slate-strong">{s.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {stages.map((from) => (
                    <tr key={from.value}>
                      <th scope="row" className="text-left text-[14px] font-semibold">{from.label}</th>
                      {stages.map((to) => {
                        const s = cellState(rows, from.value, to.value);
                        if (s === 'self') return <td key={to.value} className="h-10 rounded-[8px] bg-surface-sunken" />;
                        const on = sel?.from === from.value && sel?.to === to.value;
                        return (
                          <td key={to.value} className="p-0">
                            <button
                              type="button" aria-pressed={on} aria-label={t('cell.aria', { from: from.label, to: to.label, state: s === 'blocked' ? t('legend.blocked') : cellLabel(s) })}
                              onClick={() => setSel({ from: from.value, to: to.value })}
                              className={cn('flex h-10 w-full items-center justify-center gap-1 rounded-[8px] text-[12.5px] font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-focus', CELL[s], on && 'shadow-[inset_0_0_0_2px_var(--k-jade)]')}
                            >
                              {s === 'allowed' || s === 'open' ? <CheckIcon size={12} /> : s === 'fields' ? <OpportunitiesIcon size={12} /> : s === 'approval' ? <ApprovalsIcon size={12} /> : <CloseIcon size={10} className="text-text-disabled" />}
                              {cellLabel(s)}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="m-0 flex list-none flex-wrap items-center gap-4 p-0 text-[12.5px] text-slate-strong">
              {legend.map(([k, text]) => (
                <li key={k} className="inline-flex items-center gap-1.5"><span aria-hidden className={cn('size-3 rounded-[3px]', k === 'blocked' ? 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]' : CELL[k as 'allowed'])} />{text}</li>
              ))}
            </ul>
          </section>
          {proc && sel ? (
            <p className="m-0 flex items-start gap-3 rounded-card bg-surface-sunken p-4 text-[13px] leading-normal text-slate-strong">
              <SparklesIcon size={16} className="mt-0.5 flex-none text-slate" />
              <span>{t('approvalNote', { from: label(sel.from), to: label(sel.to), name: proc.name })} <Link href={`/${tenant}/settings/approvals`} className="font-semibold text-jade-link">{t('approvalLink')}</Link></span>
            </p>
          ) : null}
        </div>

        <aside data-testid="requirements-form">
          {sel ? (
            <AsideCard title={`${label(sel.from)} → ${label(sel.to)}`}>
              <div className="flex items-center gap-4">
                <span className="min-w-0 flex-1 text-[14px] font-medium">{t('panel.allow')}</span>
                <Switch checked={allowed} onCheckedChange={toggleAllowed} aria-label={t('panel.allow')} />
              </div>
              {fromAny ? <p className="m-0 text-[12px] text-slate">{t('panel.fromAny')}</p> : null}
              {allowed ? (
                <>
                  <Section title={t('panel.who')}>
                    <div className="flex flex-wrap items-center gap-2">
                      {(r.allowedRoleIds ?? []).map((id) => { const n = roles.data?.find((x) => x.id === id)?.label ?? id; return <Chip key={id} label={n} removeLabel={t('panel.remove', { name: n })} onRemove={() => edit((q) => ({ ...q, allowedRoleIds: (q.allowedRoleIds ?? []).filter((x) => x !== id) }))} />; })}
                      {(roles.data ?? []).filter((x) => !(r.allowedRoleIds ?? []).includes(x.id)).length ? (
                        <DropdownMenu
                          trigger={<button type="button" className="inline-flex h-8 items-center gap-1 rounded-full bg-surface px-3 text-[13px] font-medium text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken"><PlusIcon size={12} />{t('panel.role')}</button>}
                          items={(roles.data ?? []).filter((x) => !(r.allowedRoleIds ?? []).includes(x.id)).map((x) => ({ label: x.label, onSelect: () => edit((q) => ({ ...q, allowedRoleIds: [...(q.allowedRoleIds ?? []), x.id] })) }))}
                        />
                      ) : null}
                    </div>
                    <span className="text-[12px] text-slate">{(r.allowedRoleIds ?? []).length ? t('panel.whoLimited') : t('panel.whoHint')}</span>
                  </Section>
                  <Section title={t('panel.fields')}>
                    <div className="flex flex-wrap items-center gap-2">
                      {r.requiredFields.map((f) => <Chip key={f} label={fieldLabel(f)} removeLabel={t('panel.remove', { name: fieldLabel(f) })} onRemove={() => edit((q) => ({ ...q, requiredFields: q.requiredFields.filter((x) => x !== f) }))} />)}
                      {addable.length ? (
                        <DropdownMenu
                          trigger={<button type="button" className="inline-flex h-8 items-center gap-1 rounded-full bg-surface px-3 text-[13px] font-medium text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken"><PlusIcon size={12} />{t('panel.field')}</button>}
                          items={addable.map((f) => ({ label: f.label, onSelect: () => edit((q) => ({ ...q, requiredFields: [...q.requiredFields, f.apiName] })) }))}
                        />
                      ) : null}
                    </div>
                  </Section>
                  <Section title={t('panel.checklist')}>
                    <div className="flex flex-wrap items-center gap-2">
                      {r.checklist.map((c) => <Chip key={c.id} label={c.label} removeLabel={t('panel.remove', { name: c.label })} onRemove={() => edit((q) => ({ ...q, checklist: q.checklist.filter((x) => x.id !== c.id) }))} />)}
                    </div>
                    <AddChecklist placeholder={t('panel.addCheck')} onAdd={(v) => edit((q) => ({ ...q, checklist: [...q.checklist, { id: `c${Date.now().toString(36)}`, label: v }] }))} />
                  </Section>
                  <Section title={t('panel.attachments')}>
                    <NumberInput aria-label={t('panel.attachments')} min={0} value={r.requiredAttachments} onValueChange={(n) => edit((q) => ({ ...q, requiredAttachments: n ?? 0 }))} />
                  </Section>
                  <Section title={t('panel.approval')}>
                    <Select aria-label={t('panel.approval')} value={r.approvalProcessId ?? ANY} onValueChange={(v) => edit((q) => ({ ...q, approvalProcessId: v === ANY ? undefined : v }))} options={[{ value: ANY, label: t('panel.noApproval') }, ...(processes.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
                  </Section>
                  <Section title={t('panel.maxDuration')}>
                    <NumberInput aria-label={t('panel.maxDuration')} min={0} value={r.maxDurationHours ?? null} onValueChange={(n) => edit((q) => ({ ...q, maxDurationHours: n || undefined }))} />
                  </Section>
                  <Checkbox label={t('panel.condition')} checked={!!r.condition} onCheckedChange={(c) => edit((q) => ({ ...q, condition: c === true ? {} : undefined }))} />
                  <div className="flex items-start gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-px"><span className="text-[14px] font-medium">{t('panel.task')}</span><span className="text-[12px] text-slate">{t('panel.taskHint')}</span></div>
                    <Switch checked={!!r.createTask} onCheckedChange={(on) => edit((q) => ({ ...q, createTask: on ? { title: t('panel.taskDefault', { to: label(sel.to) }) } : undefined }))} aria-label={t('panel.task')} />
                  </div>
                  {r.createTask ? (
                    <Section title={t('panel.taskTitle')}>
                      <input aria-label={t('panel.taskTitle')} value={r.createTask.title} onChange={(e) => edit((q) => ({ ...q, createTask: { ...(q.createTask ?? { title: '' }), title: e.target.value } }))} className="h-9 rounded-[8px] bg-transparent px-3 text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-focus)]" />
                      <NumberInput aria-label={t('panel.taskDue')} min={0} value={r.createTask.dueInDays ?? null} onValueChange={(n) => edit((q) => ({ ...q, createTask: { ...(q.createTask ?? { title: '' }), dueInDays: n ?? undefined } }))} />
                      <span className="text-[12px] text-slate">{t('panel.taskDueHint')}</span>
                    </Section>
                  ) : null}
                </>
              ) : null}
            </AsideCard>
          ) : (
            <AsideCard title={t('panel.title')}><p className="m-0 text-[13px] text-slate">{t('panel.pick')}</p></AsideCard>
          )}
        </aside>
      </div>
      <SaveBar
        dirty={dirty} saving={save.isPending}
        summary={sel ? t('summary', { from: label(sel.from), to: label(sel.to) }) : t('summaryAll')}
        onDiscard={() => setRows(saved)}
        onSave={() => save.mutate(undefined, { onSuccess: () => { setSaved(rows); notify.success(t('saved')); } })}
      />
    </div>
  );
}
