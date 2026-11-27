'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Banner, Button, Select, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi, type WorkflowVersion } from './api';
import { STEP_CATALOG } from './catalog';
import { addStep, duplicateStep, removeStep, TRIGGER_NODE_ID, type Def } from './graph';
import { typeLabel } from './labels';
import { StepPanel } from './step-panel';
import { WorkflowCanvas } from './workflow-canvas';

const toDef = (v: WorkflowVersion): Def => ({ trigger: v.trigger, steps: v.steps });

export function WorkflowEditorPage({ id }: { id: string }) {
  const t = useTranslations('workflows');
  const { tenant } = useParams<{ tenant: string }>();
  const detail = useWfQuery(['workflow', id], () => wfApi.workflow(id));
  const [versionId, setVersionId] = useState<string | null>(null);
  const [def, setDef] = useState<Def | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(TRIGGER_NODE_ID);

  const versions = useMemo(() => [...(detail.data?.versions ?? [])].sort((a, b) => b.version - a.version), [detail.data]);
  const current = versions.find((v) => v.id === versionId) ?? versions.find((v) => v.status === 'DRAFT') ?? versions.find((v) => v.status === 'ACTIVE') ?? versions[0];

  useEffect(() => {
    if (current && (!def || current.id !== versionId)) {
      setVersionId(current.id);
      setDef(toDef(current));
      setDirty(false);
    }
  }, [current, def, versionId]);

  const save = useWfMutation((d: Def) => wfApi.saveDraft(id, current!.id, d), [['workflow', id]]);
  const publish = useWfMutation(async (d: Def) => { if (dirty) await wfApi.saveDraft(id, current!.id, d); return wfApi.publish(id, current!.id); }, [['workflow', id], ['workflows']]);
  const newDraft = useWfMutation(() => wfApi.newDraft(id, current!.id), [['workflow', id]]);
  const test = useWfMutation(() => wfApi.test(id, current!.id, {}), [['runs', id]]);

  if (detail.isLoading || !current || !def) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;
  if (detail.isError) return <Banner tone="danger">{t('errors.load')}</Banner>;
  const editable = current.status === 'DRAFT';
  const change = (d: Def) => { setDef(d); setDirty(true); };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <h1 className="text-md font-semibold">{detail.data!.name}</h1>
        <Badge tone={current.status === 'ACTIVE' ? 'accent' : 'neutral'}>{t(`status.${current.status}`)}</Badge>
        <Select
          aria-label={t('editor.version')}
          value={current.id}
          onValueChange={(v) => { setVersionId(v); setDef(toDef(versions.find((x) => x.id === v)!)); setDirty(false); }}
          options={versions.map((v) => ({ value: v.id, label: `v${v.version} · ${t(`status.${v.status}`)}` }))}
          className="w-44"
        />
        <div className="flex-1" />
        <Select
          aria-label={t('editor.addStep')}
          placeholder={t('editor.addStep')}
          value=""
          disabled={!editable}
          onValueChange={(type) => { const r = addStep(def, type, selected && selected !== TRIGGER_NODE_ID ? selected : undefined); change(r.def); setSelected(r.id); }}
          options={STEP_CATALOG.map((s) => ({ value: s.type, label: typeLabel(t, s.type) }))}
          className="w-44"
        />
        <Link href={`/${tenant}/workflows/${id}/runs`} className="text-base text-primary">{t('editor.runs')}</Link>
        {editable ? (
          <>
            <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate(def, { onSuccess: () => { setDirty(false); notify.success(t('editor.saved')); } })}>{t('editor.save')}</Button>
            <Button disabled={publish.isPending} onClick={() => publish.mutate(def, { onSuccess: () => { setDirty(false); notify.success(t('editor.published')); }, onError: () => notify.error(t('editor.publishFailed')) })}>{t('editor.publish')}</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => newDraft.mutate(undefined, { onSuccess: (v) => { setVersionId(v.id); setDef(toDef(v)); setDirty(false); } })}>{t('editor.newDraft')}</Button>
        )}
      </header>
      {!editable && <Banner tone="info">{t('editor.readOnly')}</Banner>}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <WorkflowCanvas def={def} selectedId={selected} onSelect={setSelected} onChange={change} readOnly={!editable} />
        </div>
        <aside className="w-96 shrink-0 overflow-y-auto border-l border-border bg-surface">
          {selected ? (
            <StepPanel
              def={def}
              selectedId={selected}
              readOnly={!editable}
              onChange={change}
              onDelete={(sid) => { change(removeStep(def, sid)); setSelected(null); }}
              onDuplicate={(sid) => { const r = duplicateStep(def, sid); change(r.def); setSelected(r.id); }}
              onTest={() => test.mutate(undefined, { onSuccess: (r) => notify.success(t('editor.testStarted', { id: r.id.slice(0, 8) })) })}
            />
          ) : (
            <p className="p-4 text-fg-muted">{t('panel.selectHint')}</p>
          )}
        </aside>
      </div>
    </div>
  );
}
