'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Field, Input, NumberInput, Select } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi, type Requirements, type TransitionDef } from './api';

export type DraftTransition = { fromOption: string | null; toOption: string; requirements: Requirements };
const emptyReq = (): Requirements => ({ requiredFields: [], requiredAttachments: 0, checklist: [] });
const ANY = '__any__';

/** Pure layout for the state diagram: stages on a circle, so it renders without a layout engine. */
export function diagramLayout(stages: string[], r = 120): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  stages.forEach((s, i) => { const a = (2 * Math.PI * i) / Math.max(1, stages.length) - Math.PI / 2; out[s] = { x: Math.round(r + r * Math.cos(a)), y: Math.round(r + r * Math.sin(a)) }; });
  return out;
}

export function StateDiagram({ stages, transitions, selected, onSelect }: { stages: { value: string; label: string }[]; transitions: DraftTransition[]; selected: number | null; onSelect: (i: number) => void }) {
  const pos = diagramLayout(stages.map((s) => s.value));
  const size = 280;
  return (
    <svg viewBox={`-40 -20 ${size + 80} ${size + 40}`} className="h-72 w-full" role="img" aria-label="state diagram">
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="fill-fg-muted" /></marker></defs>
      {transitions.map((t, i) => {
        const a = t.fromOption ? pos[t.fromOption] : undefined;
        const b = pos[t.toOption];
        if (!a || !b) return null;
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} markerEnd="url(#arrow)" strokeWidth={selected === i ? 3 : 1.5} className={selected === i ? 'stroke-primary' : 'stroke-fg-muted'} onClick={() => onSelect(i)} data-testid="diagram-edge" style={{ cursor: 'pointer' }} />;
      })}
      {stages.map((s) => (
        <g key={s.value} transform={`translate(${pos[s.value]!.x},${pos[s.value]!.y})`}>
          <circle r={6} className="fill-primary" />
          <text y={-12} textAnchor="middle" className="fill-fg text-xs">{s.label}</text>
        </g>
      ))}
    </svg>
  );
}

export function BlueprintEditor({ object, field, stages }: { object: string; field: string; stages: { value: string; label: string }[] }) {
  const t = useTranslations('blueprint');
  const defs = useWfQuery(['blueprint', object, field], () => wfApi.transitionDefs(object, field));
  const processes = useWfQuery(['approval-processes'], wfApi.approvalProcesses);
  const [rows, setRows] = useState<DraftTransition[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const save = useWfMutation(() => wfApi.saveTransitions(object, field, rows), [['blueprint', object, field]]);

  useEffect(() => {
    if (defs.data) setRows(defs.data.map((d: TransitionDef) => ({ fromOption: d.fromOption, toOption: d.toOption, requirements: { ...emptyReq(), ...d.requirements } })));
  }, [defs.data]);

  const stageOptions = useMemo(() => stages.map((s) => ({ value: s.value, label: s.label })), [stages]);
  const patch = (i: number, p: Partial<DraftTransition>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const patchReq = (i: number, p: Partial<Requirements>) => patch(i, { requirements: { ...rows[i]!.requirements, ...p } });
  const cur = sel !== null ? rows[sel] : undefined;

  return (
    <div className="grid gap-6 lg:grid-cols-2" data-testid="blueprint-editor">
      <div className="flex flex-col gap-3">
        <StateDiagram stages={stages} transitions={rows} selected={sel} onSelect={setSel} />
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {rows.map((r, i) => (
            <li key={i} className={`flex items-center gap-2 px-3 py-2 ${sel === i ? 'bg-surface-active' : ''}`}>
              <button className="flex-1 text-left text-base" onClick={() => setSel(i)}>{r.fromOption ? stages.find((s) => s.value === r.fromOption)?.label ?? r.fromOption : t('editor.anyStage')} {'->'} {stages.find((s) => s.value === r.toOption)?.label ?? r.toOption}</button>
              <Button size="sm" variant="ghost" onClick={() => { setRows(rows.filter((_, j) => j !== i)); setSel(null); }}>{t('editor.remove')}</Button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => { setRows([...rows, { fromOption: stages[0]?.value ?? null, toOption: stages[1]?.value ?? stages[0]?.value ?? '', requirements: emptyReq() }]); setSel(rows.length); }}>{t('editor.add')}</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => notify.success(t('editor.saved')) })}>{t('editor.save')}</Button>
        </div>
      </div>
      <div>
        {cur && sel !== null ? (
          <div className="flex flex-col gap-3" data-testid="requirements-form">
            <h2 className="text-md font-semibold">{t('editor.requirements')}</h2>
            <div className="flex gap-2">
              <Field label={t('editor.from')} className="flex-1">{(id) => <Select id={id} value={cur.fromOption ?? ANY} onValueChange={(v) => patch(sel, { fromOption: v === ANY ? null : v })} options={[{ value: ANY, label: t('editor.anyStage') }, ...stageOptions]} />}</Field>
              <Field label={t('editor.to')} className="flex-1">{(id) => <Select id={id} value={cur.toOption} onValueChange={(v) => patch(sel, { toOption: v })} options={stageOptions} />}</Field>
            </div>
            <Field label={t('editor.requiredFields')} hint={t('editor.requiredFieldsHint')}>{(id) => <Input id={id} value={cur.requirements.requiredFields.join(', ')} onChange={(e) => patchReq(sel, { requiredFields: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />}</Field>
            <Field label={t('editor.requiredAttachments')}>{(id) => <NumberInput id={id} min={0} value={cur.requirements.requiredAttachments} onValueChange={(n) => patchReq(sel, { requiredAttachments: n ?? 0 })} />}</Field>
            <Field label={t('editor.checklist')} hint={t('editor.checklistHint')}>{(id) => <Input id={id} value={cur.requirements.checklist.map((c) => c.label).join('; ')} onChange={(e) => patchReq(sel, { checklist: e.target.value.split(';').map((x) => x.trim()).filter(Boolean).map((label, k) => ({ id: `c${k + 1}`, label })) })} />}</Field>
            <Field label={t('editor.approval')}>{(id) => <Select id={id} value={cur.requirements.approvalProcessId ?? ANY} onValueChange={(v) => patchReq(sel, { approvalProcessId: v === ANY ? undefined : v })} options={[{ value: ANY, label: t('editor.noApproval') }, ...(processes.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} />}</Field>
            <Field label={t('editor.maxDuration')}>{(id) => <NumberInput id={id} min={0} value={cur.requirements.maxDurationHours ?? null} onValueChange={(n) => patchReq(sel, { maxDurationHours: n || undefined })} />}</Field>
            <Checkbox label={t('editor.hasCondition')} checked={!!cur.requirements.condition} onCheckedChange={(c) => patchReq(sel, { condition: c === true ? {} : undefined })} />
          </div>
        ) : (
          <p className="text-fg-muted">{t('editor.pick')}</p>
        )}
      </div>
    </div>
  );
}
