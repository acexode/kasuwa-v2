'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApprovalsIcon, Button, Checkbox, ChevronRightIcon, CheckIcon, CloseIcon, FileTextIcon, Field, Input, LockIcon, NumberInput, Select } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi, type Requirements, type TransitionDef } from './api';
import { BlueprintDiagram, StagePill, type Stage } from './blueprint-diagram';

export type DraftTransition = { fromOption: string | null; toOption: string; requirements: Requirements };
const emptyReq = (): Requirements => ({ requiredFields: [], requiredAttachments: 0, checklist: [] });
const ANY = '__any__';
const eyebrow = 'text-[11px] font-semibold tracking-[0.08em] text-slate uppercase';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex flex-col"><div className="flex items-center justify-between gap-2"><span className={eyebrow}>{title}</span></div>{children}</div>;
}

function Row({ icon, title, hint, onRemove, removeLabel }: { icon: ReactNode; title: string; hint?: string; onRemove?: () => void; removeLabel: string }) {
  return (
    <div className="grid min-h-10 grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 border-b border-divider text-[13.5px]">
      <span className="text-slate-strong">{icon}</span>
      <span className="flex min-w-0 flex-col py-1"><span className="truncate font-medium">{title}</span>{hint && <span className="text-xs text-slate">{hint}</span>}</span>
      {onRemove && <button type="button" aria-label={removeLabel} onClick={onRemove} className="p-1 text-slate hover:text-ink"><CloseIcon size={12} strokeWidth={2.2} /></button>}
    </div>
  );
}

function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('');
  const commit = () => { const x = v.trim(); if (x) { onAdd(x); setV(''); } };
  return <input aria-label={placeholder} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} className="mt-1.5 h-8 rounded-[8px] bg-transparent px-2.5 text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:text-slate focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]" />;
}

/** Stage line and the inline form a rep meets when they move a card, derived from the open transition. */
function RepPreview({ stages, cur }: { stages: Stage[]; cur?: DraftTransition }) {
  const t = useTranslations('blueprint');
  if (!cur) return null;
  const toIdx = stages.findIndex((s) => s.value === cur.toOption);
  const fromIdx = cur.fromOption ? stages.findIndex((s) => s.value === cur.fromOption) : Math.max(0, toIdx - 1);
  const r = cur.requirements;
  const to = stages[toIdx]?.label ?? cur.toOption;
  const locked = r.requiredFields.length + r.checklist.length + r.requiredAttachments > 0;
  return (
    <section className="flex flex-col gap-3 rounded-[12px] bg-surface p-[18px] shadow-[inset_0_0_0_1px_var(--k-ring)]" aria-label={t('preview.title')}>
      <span className={eyebrow}>{t('preview.title')}</span>
      <div className="grid grid-cols-[minmax(0,1fr)_240px] gap-6 max-md:grid-cols-1">
        <div className="flex flex-col gap-2">
          <nav className="flex gap-1.5 rounded-[4px] p-3 shadow-[inset_0_0_0_1px_var(--k-ring-control)]" aria-label={t('preview.stageLine')}>
            {stages.map((s, i) => (
              <span key={s.value} className="flex flex-1 flex-col gap-1.5">
                <span className={`block h-0.5 rounded-[1px] ${i === fromIdx ? 'bg-jade' : i < fromIdx ? 'bg-text-disabled' : 'bg-ring-control'}`} />
                <span className={`inline-flex items-center gap-1 text-[12.5px] whitespace-nowrap ${i === fromIdx ? 'font-semibold text-ink' : 'text-slate-strong'}`}>
                  {i < fromIdx && <CheckIcon size={11} strokeWidth={2.6} />}
                  {s.label}
                  {i === toIdx && locked && <LockIcon size={11} strokeWidth={2.2} />}
                </span>
              </span>
            ))}
          </nav>
          {locked && <span className="text-[12.5px] text-slate-strong">{t('preview.lockNote', { stage: to, n: r.requiredFields.length })}</span>}
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[12.5px] text-slate">{t('preview.dropping', { stage: to })}</span>
          <div className="flex flex-col gap-2 rounded-[4px] border border-jade bg-surface px-3 py-2.5">
            <span className="text-[12.5px] text-slate-strong">{locked ? t('preview.needs', { stage: to, fields: r.requiredFields.length, checks: r.checklist.length }) : t('preview.noRules', { stage: to })}</span>
            {r.requiredFields.map((f) => <span key={f} className="flex h-[30px] items-center rounded-[6px] border border-dashed border-ring-control px-2 text-[12.5px] text-slate">{f}</span>)}
            {r.checklist.length > 0 && <span className="text-[12.5px]">{r.checklist.map((c) => `☐ ${c.label}`).join(' · ')}</span>}
          </div>
        </div>
      </div>
    </section>
  );
}

export function BlueprintEditor({ object, field, stages, title, toolbar }: { object: string; field: string; stages: Stage[]; title?: string; toolbar?: ReactNode }) {
  const t = useTranslations('blueprint');
  const defs = useWfQuery(['blueprint', object, field], () => wfApi.transitionDefs(object, field));
  const processes = useWfQuery(['approval-processes'], wfApi.approvalProcesses);
  const [rows, setRows] = useState<DraftTransition[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const save = useWfMutation(() => wfApi.saveTransitions(object, field, rows), [['blueprint', object, field]]);

  useEffect(() => {
    if (defs.data) { setRows(defs.data.map((d: TransitionDef) => ({ fromOption: d.fromOption, toOption: d.toOption, requirements: { ...emptyReq(), ...d.requirements } }))); setSel(defs.data.length ? 0 : null); }
  }, [defs.data]);

  const stageOptions = useMemo(() => stages.map((s) => ({ value: s.value, label: s.label })), [stages]);
  const label = (v: string | null) => (v ? stages.find((s) => s.value === v)?.label ?? v : t('editor.anyStage'));
  const patch = (i: number, p: Partial<DraftTransition>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const patchReq = (i: number, p: Partial<Requirements>) => patch(i, { requirements: { ...rows[i]!.requirements, ...p } });
  const cur = sel !== null ? rows[sel] : undefined;

  const edges = rows.map((r) => {
    const q = r.requirements;
    const bits = [
      q.requiredFields.length ? t('diagram.fields', { n: q.requiredFields.length }) : '',
      q.checklist.length ? t('diagram.checks', { n: q.checklist.length }) : '',
      q.requiredAttachments ? t('diagram.files', { n: q.requiredAttachments }) : '',
      q.approvalProcessId ? t('diagram.approval') : '',
    ].filter(Boolean);
    const rules = bits.join(' · ') || t('diagram.noRules');
    return { from: r.fromOption, to: r.toOption, label: r.fromOption === null ? t('diagram.anyTo', { stage: label(r.toOption), rules }) : rules };
  });
  const rm = (arr: unknown[], k: number) => arr.filter((_, j) => j !== k);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface" data-testid="blueprint-editor">
      <header className="flex min-h-[60px] flex-wrap items-center gap-2.5 border-b border-ring px-6 py-2 [--k-ctl-h:36px] [--k-ctl-h-sm:36px]">
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-[18px] font-semibold">{title ?? t('title')}</h1>
          <span className="text-[12.5px] text-slate">{t('summary', { stages: stages.length, moves: rows.length })}</span>
        </div>
        {toolbar}
        <Button variant="secondary" onClick={() => { setRows([...rows, { fromOption: stages[0]?.value ?? null, toOption: stages[1]?.value ?? stages[0]?.value ?? '', requirements: emptyReq() }]); setSel(rows.length); }}>{t('editor.add')}</Button>
        <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => notify.success(t('editor.saved')) })}>{t('editor.save')}</Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col gap-[22px] overflow-y-auto p-6" style={{ backgroundColor: 'var(--k-canvas)', backgroundImage: 'radial-gradient(var(--k-ring-control) 1px, transparent 1.2px)', backgroundSize: '16px 16px' }}>
          <BlueprintDiagram stages={stages} edges={edges} selected={sel} onSelect={setSel} />
          <div className="flex flex-wrap items-center gap-4 text-[12.5px] text-slate-strong">
            <span>{t('diagram.caption')}</span>
            <span className="inline-flex items-center gap-2"><svg width="22" height="2" aria-hidden><line x1="0" y1="1" x2="22" y2="1" stroke="var(--k-text-disabled)" strokeWidth="1.5" strokeDasharray="4 4" /></svg>{t('diagram.legend')}</span>
          </div>
          <RepPreview stages={stages} cur={cur} />
        </div>
        <aside className="w-[380px] shrink-0 overflow-y-auto border-l border-ring bg-surface px-5 py-[18px] [--k-ctl-h:34px]" data-testid="requirements-form">
          {cur && sel !== null ? (
            <div className="flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className={eyebrow}>{t('editor.transition')}</span>
                <span className="flex items-center gap-2">
                  <StagePill stage={cur.fromOption ? stages.find((s) => s.value === cur.fromOption) ?? { value: cur.fromOption, label: cur.fromOption } : { value: ANY, label: t('editor.anyStage') }} />
                  <ChevronRightIcon size={14} strokeWidth={2.2} className="text-slate" />
                  <StagePill stage={stages.find((s) => s.value === cur.toOption) ?? { value: cur.toOption, label: cur.toOption }} />
                </span>
              </div>
              <div className="flex gap-2">
                <Field label={t('editor.from')} className="flex-1">{(id) => <Select id={id} value={cur.fromOption ?? ANY} onValueChange={(v) => patch(sel, { fromOption: v === ANY ? null : v })} options={[{ value: ANY, label: t('editor.anyStage') }, ...stageOptions]} />}</Field>
                <Field label={t('editor.to')} className="flex-1">{(id) => <Select id={id} value={cur.toOption} onValueChange={(v) => patch(sel, { toOption: v })} options={stageOptions} />}</Field>
              </div>
              <Section title={t('editor.requiredFields')}>
                {cur.requirements.requiredFields.map((f, k) => <Row key={f} icon={<FileTextIcon size={14} />} title={f} hint={t('editor.fieldHint')} removeLabel={t('editor.remove')} onRemove={() => patchReq(sel, { requiredFields: rm(cur.requirements.requiredFields, k) as string[] })} />)}
                <AddRow placeholder={t('editor.addField')} onAdd={(v) => patchReq(sel, { requiredFields: [...cur.requirements.requiredFields, ...v.split(',').map((x) => x.trim()).filter(Boolean)] })} />
              </Section>
              <Field label={t('editor.requiredAttachments')}>{(id) => <NumberInput id={id} min={0} value={cur.requirements.requiredAttachments} onValueChange={(n) => patchReq(sel, { requiredAttachments: n ?? 0 })} />}</Field>
              <Section title={t('editor.checklist')}>
                {cur.requirements.checklist.map((c, k) => <Row key={c.id} icon={<CheckIcon size={14} />} title={c.label} hint={t('editor.checklistHintRow')} removeLabel={t('editor.remove')} onRemove={() => patchReq(sel, { checklist: rm(cur.requirements.checklist, k) as Requirements['checklist'] })} />)}
                <AddRow placeholder={t('editor.addCheck')} onAdd={(v) => patchReq(sel, { checklist: [...cur.requirements.checklist, { id: `c${Date.now().toString(36)}`, label: v }] })} />
              </Section>
              <Section title={t('editor.approver')}>
                {cur.requirements.approvalProcessId && <Row icon={<ApprovalsIcon size={14} />} title={processes.data?.find((p) => p.id === cur.requirements.approvalProcessId)?.name ?? cur.requirements.approvalProcessId} removeLabel={t('editor.remove')} onRemove={() => patchReq(sel, { approvalProcessId: undefined })} />}
                <div className="pt-1.5"><Select aria-label={t('editor.approval')} value={cur.requirements.approvalProcessId ?? ANY} onValueChange={(v) => patchReq(sel, { approvalProcessId: v === ANY ? undefined : v })} options={[{ value: ANY, label: t('editor.noApproval') }, ...(processes.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} /></div>
              </Section>
              <Field label={t('editor.maxDuration')}>{(id) => <NumberInput id={id} min={0} value={cur.requirements.maxDurationHours ?? null} onValueChange={(n) => patchReq(sel, { maxDurationHours: n || undefined })} />}</Field>
              <Checkbox label={t('editor.hasCondition')} checked={!!cur.requirements.condition} onCheckedChange={(c) => patchReq(sel, { condition: c === true ? {} : undefined })} />
              <Button variant="ghost" size="sm" className="self-start text-status-critical-text" onClick={() => { setRows(rm(rows, sel) as DraftTransition[]); setSel(null); }}>{t('editor.removeTransition')}</Button>
            </div>
          ) : (
            <p className="text-slate">{t('editor.pick')}</p>
          )}
        </aside>
      </div>
    </div>
  );
}
