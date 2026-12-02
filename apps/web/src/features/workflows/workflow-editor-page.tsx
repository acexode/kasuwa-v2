'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, ChevronDownIcon, DropdownMenu, AiHistoryIcon as HistoryIcon, Skeleton } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useWfMutation, useWfQuery, wfApi } from './api';
import { toDef } from './def';
import { duplicateStep, removeStep, TRIGGER_NODE_ID, type Def } from './graph';
import { StepPanel } from './step-panel';
import { VersionDiffDialog } from './version-diff';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';
import { WorkflowCanvas } from './workflow-canvas';


export function WorkflowEditorPage({ id }: { id: string }) {
  const t = useTranslations('workflows');
  const { tenant } = useParams<{ tenant: string }>();
  const detail = useWfQuery(['workflow', id], () => wfApi.workflow(id));
  const [versionId, setVersionId] = useState<string | null>(null);
  const [def, setDef] = useState<Def | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(TRIGGER_NODE_ID);
  const [diffOpen, setDiffOpen] = useState(false);
  const diffOn = useLabFlag('workflow-versions-diff');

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

  const act = useRef<{ test: () => void; publish: () => void; editable: boolean }>({ test: () => {}, publish: () => {}, editable: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter' || !act.current.editable) return;
      e.preventDefault();
      if (e.shiftKey) act.current.test(); else act.current.publish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (detail.isLoading || !current || !def) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;
  if (detail.isError) return <Banner tone="danger">{t('errors.load')}</Banner>;
  const editable = current.status === 'DRAFT';
  const change = (d: Def) => { setDef(d); setDirty(true); };

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isMac ? '⌘' : 'Ctrl+';
  const shiftEnter = isMac ? '⇧↵' : '⇧↵';
  const doTest = () => test.mutate(undefined, { onSuccess: (r) => notify.success(t('editor.testStarted', { id: r.id.slice(0, 8) })) });
  const doPublish = () => publish.mutate(def, { onSuccess: () => { setDirty(false); notify.success(t('editor.published')); }, onError: () => notify.error(t('editor.publishFailed')) });
  act.current = { test: doTest, publish: doPublish, editable };
  const active = versions.find((v) => v.status === 'ACTIVE');
  const tone = current.status === 'ACTIVE' ? 'bg-tag-jade text-tag-jade-fg' : 'bg-tag-stone text-tag-stone-fg';
  const dot = current.status === 'ACTIVE' ? 'bg-tag-jade-fg' : 'bg-tag-stone-dot';
  const object = typeof def.trigger.settings.object === 'string' ? def.trigger.settings.object : '';

  return (
    <div className="flex h-full flex-col bg-surface">
      <header className="flex min-h-[60px] items-center gap-2.5 border-b border-ring bg-surface px-6 py-2 [--k-ctl-h:36px] [--k-ctl-h-sm:36px]">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[18px] font-semibold">{detail.data!.name}</h1>
            <span className={`inline-flex h-[22px] items-center gap-[5px] rounded-[3px] px-[7px] text-[12.5px] font-semibold whitespace-nowrap ${tone}`}>
              <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />{t(`status.${current.status}`)}
            </span>
            {active && current.status !== 'ACTIVE' && <span className="text-[12.5px] text-slate">{t('flow.activeVersion', { v: active.version })}</span>}
          </div>
          <span className="text-[12.5px] text-slate">{t('flow.subtitle', { object: object || '-' })}</span>
        </div>
        <DropdownMenu
          align="end"
          items={versions.map((v) => ({ label: `v${v.version} · ${t(`status.${v.status}`)}`, onSelect: () => { setVersionId(v.id); setDef(toDef(v)); setDirty(false); } }))}
          trigger={
            <button type="button" aria-label={t('editor.version')} className="inline-flex h-9 items-center gap-1.5 rounded-control border border-ring-control bg-surface px-2.5 text-[13.5px] text-ink hover:bg-surface-sunken">
              <HistoryIcon size={14} />
              {active && active.id !== current.id ? t('flow.versionPair', { v: current.version, s: t(`status.${current.status}`).toLowerCase(), a: active.version }) : `v${current.version} · ${t(`status.${current.status}`)}`}
              <ChevronDownIcon size={12} strokeWidth={2.2} />
            </button>
          }
        />
        {diffOn && versions.length > 1 && (
          <Button variant="secondary" onClick={() => setDiffOpen(true)}>{t('diff.open')}</Button>
        )}
        <Link href={`/${tenant}/workflows/${id}/runs`} className="text-[13.5px] text-slate-strong hover:text-ink">{t('editor.runs')}</Link>
        {editable ? (
          <>
            <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate(def, { onSuccess: () => { setDirty(false); notify.success(t('editor.saved')); } })}>{t('editor.save')}</Button>
            <Button variant="secondary" onClick={doTest}>{t('flow.testRun')} · {mod}{shiftEnter}</Button>
            <Button variant="primary" disabled={publish.isPending} onClick={doPublish}>
              {t('flow.publish', { v: current.version })}
              <span className="font-mono text-[11px] text-fg-on-primary/70">{mod}↵</span>
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => newDraft.mutate(undefined, { onSuccess: (v) => { setVersionId(v.id); setDef(toDef(v)); setDirty(false); } })}>{t('editor.newDraft')}</Button>
        )}
      </header>
      {!editable && <Banner tone="info">{t('editor.readOnly')}</Banner>}
      {diffOn && <VersionDiffDialog open={diffOpen} onOpenChange={setDiffOpen} versions={versions} currentId={current.id} />}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <WorkflowCanvas def={def} selectedId={selected} onSelect={setSelected} onChange={change} readOnly={!editable} />
        </div>
        <aside className="relative w-[400px] shrink-0 overflow-y-auto border-l border-ring bg-surface [--k-ctl-h:34px]">
          {selected ? (
            <StepPanel
              def={def}
              selectedId={selected}
              readOnly={!editable}
              onChange={change}
              onClose={() => setSelected(null)}
              onDelete={(sid) => { change(removeStep(def, sid)); setSelected(null); }}
              onDuplicate={(sid) => { const r = duplicateStep(def, sid); change(r.def); setSelected(r.id); }}
            />
          ) : (
            <p className="p-5 text-slate">{t('panel.selectHint')}</p>
          )}
        </aside>
      </div>
    </div>
  );
}
