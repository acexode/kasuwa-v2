'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Card, Checkbox, Field, Input, Select, Skeleton, Switch, Tag, Textarea } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useObjectMeta } from '@/features/objects/use-object';
import { sales, type Pipeline } from './api';
import { keyFromName, moveItem, requirableFields, toDraft, toPayload, validateDraft, type StageDraft } from './stage-draft';

const blank = (): StageDraft[] => [
  { key: 'QUALIFY', name: 'Qualify', probability: '20', type: 'OPEN', rotAfterDays: '14', tips: '', checklist: '', requiredFields: [] },
  { key: 'WON', name: 'Won', probability: '100', type: 'WON', rotAfterDays: '', tips: '', checklist: '', requiredFields: [] },
  { key: 'LOST', name: 'Lost', probability: '0', type: 'LOST', rotAfterDays: '', tips: '', checklist: '', requiredFields: [] },
];

function StageEditor({ pipeline }: { pipeline: Pipeline }) {
  const t = useTranslations('sales.pipelines');
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState<StageDraft[]>(() => pipeline.stages.map(toDraft));
  useEffect(() => setDrafts(pipeline.stages.map(toDraft)), [pipeline]);
  const deal = useObjectMeta('opportunity');
  const requirable = requirableFields(deal.data?.fields ?? []);
  const problems = validateDraft(drafts);
  const save = useMutation({
    mutationFn: () => sales.replaceStages(pipeline.id, toPayload(drafts, pipeline.stages)),
    onSuccess: () => { notify.success(t('saved')); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales') }); },
    onError: (e) => notify.error(e),
  });
  const set = (i: number, patch: Partial<StageDraft>) => setDrafts((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const has = (i: number, field: string) => problems.some((p) => p.index === i && p.field === field);

  return (
    <div className="flex flex-col gap-3">
      {problems.filter((p) => p.index === -1).map((p) => <p key={p.code} role="alert" className="text-sm text-danger">{t(`problem.${p.code}`)}</p>)}
      <ol className="flex flex-col gap-2">
        {drafts.map((d, i) => (
          <li key={i} className="grid grid-cols-12 items-end gap-2 rounded border border-border p-2" data-testid={`stage-row-${i}`}>
            <Field label={t('stageName')} className="col-span-3" error={has(i, 'name') ? t('problem.required') : undefined}>
              {(id) => <Input id={id} value={d.name} onChange={(e) => set(i, { name: e.target.value, ...(pipeline.stages.some((s) => s.key === d.key) ? {} : { key: keyFromName(e.target.value) }) })} />}
            </Field>
            <Field label={t('stageKey')} className="col-span-2" error={has(i, 'key') ? t('problem.key') : undefined}>
              {(id) => <Input id={id} value={d.key} disabled={pipeline.stages.some((s) => s.key === d.key)} onChange={(e) => set(i, { key: e.target.value.toUpperCase() })} />}
            </Field>
            <Field label={t('type')} className="col-span-2">
              {(id) => <Select id={id} value={d.type} onValueChange={(v) => set(i, { type: v as StageDraft['type'] })} options={['OPEN', 'WON', 'LOST'].map((v) => ({ value: v, label: t(`types.${v}`) }))} />}
            </Field>
            <Field label={t('probability')} className="col-span-1" error={has(i, 'probability') ? t('problem.range') : undefined}>
              {(id) => <Input id={id} inputMode="numeric" disabled={d.type !== 'OPEN'} value={d.type === 'WON' ? '100' : d.type === 'LOST' ? '0' : d.probability} onChange={(e) => set(i, { probability: e.target.value })} />}
            </Field>
            <Field label={t('rotAfter')} className="col-span-1">
              {(id) => <Input id={id} inputMode="numeric" disabled={d.type !== 'OPEN'} value={d.rotAfterDays} onChange={(e) => set(i, { rotAfterDays: e.target.value.replace(/\D/g, '') })} />}
            </Field>
            <div className="col-span-3 flex justify-end gap-1">
              <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => setDrafts((x) => moveItem(x, i, i - 1))}>{t('up')}</Button>
              <Button size="sm" variant="ghost" disabled={i === drafts.length - 1} onClick={() => setDrafts((x) => moveItem(x, i, i + 1))}>{t('down')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setDrafts((x) => x.filter((_, j) => j !== i))}>{t('remove')}</Button>
            </div>
            <Field label={t('checklist')} hint={t('checklistHint')} className="col-span-6">{(id) => <Input id={id} value={d.checklist} onChange={(e) => set(i, { checklist: e.target.value })} />}</Field>
            <Field label={t('tips')} className="col-span-6">{(id) => <Textarea id={id} rows={1} value={d.tips} onChange={(e) => set(i, { tips: e.target.value })} />}</Field>
            {d.type !== 'LOST' && requirable.length > 0 && (
              <fieldset className="col-span-12 flex flex-col gap-1" data-testid={`stage-required-${i}`}>
                <legend className="text-[13px] font-medium text-slate-strong">{t('requiredFields')}</legend>
                <span className="text-[13px] text-slate">{t('requiredFieldsHint')}</span>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {requirable.map((f) => (
                    <Checkbox key={f.apiName} label={f.label} checked={d.requiredFields.includes(f.apiName)}
                      onCheckedChange={(v) => set(i, { requiredFields: v === true ? [...d.requiredFields, f.apiName] : d.requiredFields.filter((x) => x !== f.apiName) })} />
                  ))}
                </div>
              </fieldset>
            )}
          </li>
        ))}
      </ol>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setDrafts((x) => [...x, { key: '', name: '', probability: '50', type: 'OPEN', rotAfterDays: '', tips: '', checklist: '', requiredFields: [] }])}>{t('addStage')}</Button>
        <Button variant="primary" disabled={problems.length > 0 || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
      </div>
    </div>
  );
}

/** Settings > Pipelines: create pipelines, order stages, set probability, rot thresholds, checklist and tips. */
export function PipelinesAdminPage() {
  const t = useTranslations('sales.pipelines');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk(getTenant(), 'sales', 'pipelines', 'all'), queryFn: () => sales.pipelines(true) });
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState('');
  const current = q.data?.find((p) => p.id === selected) ?? q.data?.[0];
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales') });
  const create = useMutation({
    mutationFn: () => sales.createPipeline({ name, stages: toPayload(blank()) }),
    onSuccess: (p) => { setName(''); setSelected(p.id); refresh(); },
    onError: (e) => notify.error(e),
  });
  const patch = useMutation({ mutationFn: (v: { id: string; body: unknown }) => sales.updatePipeline(v.id, v.body), onSuccess: refresh, onError: (e) => notify.error(e) });
  const remove = useMutation({ mutationFn: (id: string) => sales.deletePipeline(id), onSuccess: () => { setSelected(null); refresh(); }, onError: (e) => notify.error(e) });

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-fg-muted">{t('intro')}</p>
      {q.isLoading ? <Skeleton className="h-40" /> : (
        <div className="grid grid-cols-[14rem_1fr] gap-4">
          <div className="flex flex-col gap-2">
            <ul className="flex flex-col gap-1">
              {q.data?.map((p) => (
                <li key={p.id}>
                  <Button variant={p.id === current?.id ? 'secondary' : 'ghost'} className="w-full justify-start" onClick={() => setSelected(p.id)}>
                    {p.name} {p.isDefault && <Tag color="blue">{t('default')}</Tag>} {!p.isActive && <Tag color="gray">{t('inactive')}</Tag>}
                  </Button>
                </li>
              ))}
            </ul>
            <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
              <Input aria-label={t('newName')} placeholder={t('newName')} value={name} onChange={(e) => setName(e.target.value)} />
              <Button type="submit" disabled={!name.trim() || create.isPending}>{t('create')}</Button>
            </form>
          </div>
          {current && (
            <Card className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Input aria-label={t('name')} defaultValue={current.name} key={current.id} onBlur={(e) => e.target.value.trim() && e.target.value !== current.name && patch.mutate({ id: current.id, body: { name: e.target.value.trim() } })} className="max-w-xs" />
                <Switch checked={current.isDefault} disabled={current.isDefault} onCheckedChange={() => patch.mutate({ id: current.id, body: { isDefault: true } })} label={t('default')} />
                <Switch checked={current.isActive} disabled={current.isDefault} onCheckedChange={(v) => patch.mutate({ id: current.id, body: { isActive: v } })} label={t('active')} />
                <Button className="ml-auto" variant="danger" size="sm" disabled={current.isDefault} onClick={() => remove.mutate(current.id)}>{t('delete')}</Button>
              </div>
              <StageEditor pipeline={current} />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
