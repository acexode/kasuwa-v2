'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Banner, Button, CheckIcon, ClockIcon, CloseIcon, EmptyState, RetryIcon, Skeleton, Switch } from '@kasuwa/ui';
import { useWfMutation, useWfQuery, wfApi, type RunStatus, type StepRunState, type WorkflowRun } from './api';
import { toDef } from './def';
import { typeLabel } from './labels';
import { WorkflowCanvas } from './workflow-canvas';

const isOk = (s?: string) => s === 'COMPLETED' || s === 'SUCCESS';
const chip = (s: string) => (isOk(s) ? 'text-jade-text' : s === 'FAILED' ? 'text-status-critical-text' : s === 'WAITING' || s === 'RUNNING' ? 'text-champagne-text' : 'text-slate');
const StatusIcon = ({ s, size = 14 }: { s: string; size?: number }) => (isOk(s) ? <CheckIcon size={size} strokeWidth={2.4} /> : s === 'FAILED' ? <CloseIcon size={size} strokeWidth={2.4} /> : s === 'STOPPED' ? <CloseIcon size={size} strokeWidth={2.4} /> : s === 'RUNNING' || s === 'WAITING' ? <RetryIcon size={size} strokeWidth={2.4} /> : <ClockIcon size={size} strokeWidth={2.4} />);
const dur = (a?: string, b?: string) => (a && b ? `${((Date.parse(b) - Date.parse(a)) / 1000).toFixed(1)}s` : '');
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const humanize = (s: string) => s.replace(/[_-]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const scalar = (v: unknown) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v));

const eyebrow = 'text-[11px] font-semibold tracking-[0.08em] text-slate uppercase';

function KeyRows({ data }: { data: unknown }) {
  const rows = data && typeof data === 'object' && !Array.isArray(data) ? Object.entries(data as Record<string, unknown>) : [['value', data] as [string, unknown]];
  return (
    <div className="flex flex-col">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[130px_minmax(0,1fr)] gap-2.5 border-b border-divider py-1.5 text-[13px]">
          <span className="text-slate">{humanize(k)}</span>
          <span className={typeof v === 'object' && v !== null ? 'font-mono text-xs break-all' : 'break-words'}>{scalar(v)}</span>
        </div>
      ))}
    </div>
  );
}

function StepResult({ id, index, s, type, name }: { id: string; index: number; s: StepRunState; type?: string; name?: string }) {
  const t = useTranslations('workflows');
  const [raw, setRaw] = useState(false);
  const label = type ? typeLabel(t, type) : id;
  return (
    <div className="flex flex-col gap-3.5 px-5 py-[18px]" data-testid="step-result">
      <div className="flex items-center justify-between gap-2">
        <span className={eyebrow}>{t('run.stepEyebrow', { n: index + 1, type: label })}</span>
        <span className={`inline-flex items-center gap-1 text-[13px] font-semibold ${chip(s.status)}`}>
          <StatusIcon s={s.status} size={12} />
          {isOk(s.status) ? t('runStatus.COMPLETED') : s.status === 'FAILED' ? t('runStatus.FAILED') : s.status}
          {dur(s.startedAt, s.finishedAt) && ` · ${dur(s.startedAt, s.finishedAt)}`}
        </span>
      </div>
      <h2 className="text-[17px] font-semibold">{name || label}</h2>
      {s.error && <Banner tone="danger">{s.error}</Banner>}
      {s.output !== undefined && (
        <div className="flex flex-col">
          <span className={eyebrow}>{t('run.output')}</span>
          {raw ? <pre className="mt-1.5 max-h-72 overflow-auto rounded-chip bg-surface-sunken p-2.5 font-mono text-xs">{JSON.stringify(s.output, null, 2)}</pre> : <KeyRows data={s.output} />}
        </div>
      )}
      {s.output !== undefined && (
        <label className="flex items-center gap-2.5 text-[13px] text-slate-strong">
          <Switch checked={raw} onCheckedChange={(v) => setRaw(v === true)} aria-label={t('run.viewRaw')} />
          {t('run.viewRaw')} <span className="font-mono text-xs text-slate">JSON</span>
        </label>
      )}
      <div className="flex flex-col gap-1.5 border-t border-divider pt-3">
        <span className={eyebrow}>{t('run.attemptsLabel')}</span>
        <span className="text-[13px] leading-[1.55] text-slate-strong">
          {s.attempts > 1 && <span className="font-semibold text-champagne-text">{t('run.retried', { n: s.attempts - 1 })} </span>}
          {t('runs.attempts', { n: s.attempts })}
        </span>
        {s.logs.length > 0 && <pre className="font-mono text-xs whitespace-pre-wrap text-slate-strong">{s.logs.join('\n')}</pre>}
      </div>
    </div>
  );
}

export function RunDetail({ runId, workflowName, workflowId }: { runId: string; workflowName?: string; workflowId: string }) {
  const t = useTranslations('workflows');
  const run = useWfQuery(['run', runId], () => wfApi.run(runId));
  const wf = useWfQuery(['workflow', workflowId], () => wfApi.workflow(workflowId));
  const stop = useWfMutation(() => wfApi.stopRun(runId), [['run', runId]]);
  const retry = useWfMutation(() => wfApi.retryRun(runId), [['run', runId]]);
  const r = run.data;
  const steps = useMemo(() => Object.entries(r?.state?.steps ?? {}), [r]);
  const version = wf.data?.versions.find((v) => v.id === r?.versionId);
  const def = version && version.steps?.length ? toDef(version) : null;
  const [picked, setPicked] = useState<string | null>(null);
  if (run.isLoading) return <Skeleton className="m-4 h-32 w-[calc(100%-2rem)]" />;
  if (!r) return null;
  const sel = picked ?? steps.find(([, s]) => s.status === 'FAILED')?.[0] ?? steps[0]?.[0] ?? null;
  const selState = sel ? r.state?.steps?.[sel] : undefined;
  const selStep = def?.steps.find((s) => s.id === sel);
  const total = dur(r.startedAt, r.finishedAt);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="run-detail">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-divider px-6 py-2.5 text-[13px] text-slate-strong">
        <span className="font-semibold text-ink">{t('run.title', { id: r.id.slice(0, 6) })}</span>
        <span className={`inline-flex items-center gap-1.5 font-semibold ${chip(r.status)}`}><StatusIcon s={r.status} size={12} />{t(`runStatus.${r.status}`)}</span>
        <span>{t('run.started', { at: when(r.startedAt) })}{total && ` · ${total}`}</span>
        <span>{t('run.triggeredBy', { type: r.triggerType })}</span>
        <div className="flex-1" />
        {(r.status === 'RUNNING' || r.status === 'WAITING' || r.status === 'ENQUEUED') && <Button size="sm" variant="secondary" onClick={() => stop.mutate()}>{t('runs.stop')}</Button>}
        {r.status === 'FAILED' && <Button size="sm" variant="primary" onClick={() => retry.mutate()}>{t('runs.retry')}</Button>}
      </div>
      {r.error && <Banner tone="danger">{r.error}</Banner>}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto">
          {def ? (
            <WorkflowCanvas def={def} run={r.state?.steps ?? {}} selectedId={sel} onSelect={(id) => setPicked(id)} onChange={() => {}} readOnly />
          ) : (
            <ol className="flex flex-col gap-2 p-6">
              {steps.map(([sid, s], i) => (
                <li key={sid}>
                  <button type="button" onClick={() => setPicked(sid)} className={`flex w-full items-center gap-2.5 rounded-[4px] px-3 py-2.5 text-left shadow-[0_0_0_1px_var(--k-ring-control)] ${sid === sel ? 'bg-primary-subtle' : 'bg-surface'}`}>
                    <span className={chip(s.status)}><StatusIcon s={s.status} /></span>
                    <span className="flex-1 text-[13.5px] font-semibold">{i + 1}. {sid}</span>
                    <span className="font-mono text-[11px] text-slate">{dur(s.startedAt, s.finishedAt)}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
        <aside className="w-[400px] shrink-0 overflow-y-auto border-l border-ring bg-surface">
          {sel && selState ? <StepResult id={sel} index={steps.findIndex(([k]) => k === sel)} s={selState} type={selStep?.type} name={selStep?.name} /> : <p className="p-5 text-slate">{t('runs.pick')}</p>}
        </aside>
      </div>
    </div>
  );
}

function RunRow({ r, on, onPick }: { r: WorkflowRun; on: boolean; onPick: () => void }) {
  const t = useTranslations('workflows');
  return (
    <li>
      <button
        type="button" onClick={onPick}
        className={`grid w-full grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-divider py-2.5 pr-3.5 pl-4 text-left hover:bg-surface-sunken ${on ? 'bg-primary-subtle shadow-[inset_2px_0_0_var(--k-jade)]' : ''}`}
      >
        <span className={chip(r.status)} aria-label={t(`runStatus.${r.status}`)}><StatusIcon s={r.status} /></span>
        <span className="flex min-w-0 flex-col gap-[3px]">
          <span className="truncate text-[12.5px] font-medium">{r.triggerType}</span>
          <span className="text-xs text-slate">{r.startedAt ? when(r.startedAt) : r.id.slice(0, 8)}</span>
        </span>
        <span className="font-mono text-xs text-slate-strong">{dur(r.startedAt, r.finishedAt)}</span>
      </button>
    </li>
  );
}

export function RunsPage({ workflowId, initialRunId }: { workflowId: string; initialRunId?: string }) {
  const t = useTranslations('workflows');
  const tenant = useParams<{ tenant: string }>()?.tenant;
  const [status, setStatus] = useState<RunStatus | undefined>();
  const [selected, setSelected] = useState<string | null>(initialRunId ?? null);
  const runs = useWfQuery(['runs', workflowId, status ?? 'all'], () => wfApi.runs(workflowId, status));
  const wf = useWfQuery(['workflow', workflowId], () => wfApi.workflow(workflowId));
  const failed = runs.data?.filter((r) => r.status === 'FAILED').length ?? 0;
  const active = wf.data?.activeVersionId ? wf.data.versions.find((v) => v.id === wf.data!.activeVersionId) : undefined;
  return (
    <div className="flex h-full flex-col bg-surface">
      <header className="flex min-h-[60px] items-center gap-2.5 border-b border-ring px-6 py-2 [--k-ctl-h:36px] [--k-ctl-h-sm:36px]">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[18px] font-semibold">{wf.data?.name ?? t('run.runsTitle')}</h1>
            {active && <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[3px] bg-tag-moss px-[7px] text-[12.5px] font-semibold whitespace-nowrap text-tag-moss-fg"><span aria-hidden className="size-1.5 rounded-full bg-tag-moss-dot" />{t('run.activeChip', { v: active.version })}</span>}
          </div>
          <span className="text-[12.5px] text-slate">{t('run.subtitle', { n: runs.data?.length ?? 0, failed })}</span>
        </div>
        <Link href={`/${tenant}/workflows/${workflowId}`} className="inline-flex h-9 items-center rounded-control border border-ring-control bg-surface px-3 text-[13.5px] font-medium whitespace-nowrap hover:bg-surface-sunken">{t('run.editWorkflow')}</Link>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-ring">
          <div className="flex items-center justify-between gap-2 border-b border-divider px-4 py-3">
            <span className={eyebrow}>{t('run.listTitle')}</span>
            <span className="text-xs text-slate">{t('run.listCount', { n: runs.data?.length ?? 0, failed })}</span>
          </div>
          <div className="flex flex-wrap gap-0.5 border-b border-divider px-3 py-2">
            {([undefined, 'FAILED', 'WAITING', 'RUNNING', 'COMPLETED'] as (RunStatus | undefined)[]).map((s) => (
              <button key={s ?? 'all'} type="button" aria-pressed={s === status} onClick={() => setStatus(s)} className={`h-6 rounded-chip px-2 text-xs font-medium ${s === status ? 'bg-jade text-fg-on-primary' : 'text-slate-strong hover:bg-surface-sunken'}`}>{s ? t(`runStatus.${s}`) : t('runs.all')}</button>
            ))}
          </div>
          {runs.isLoading && <Skeleton className="m-3 h-24" />}
          {runs.data?.length === 0 && <EmptyState title={t('runs.empty')} />}
          <ul>{runs.data?.map((r) => <RunRow key={r.id} r={r} on={selected === r.id} onPick={() => setSelected(r.id)} />)}</ul>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {selected ? <RunDetail runId={selected} workflowId={workflowId} workflowName={wf.data?.name} /> : <EmptyState title={t('runs.pick')} />}
        </div>
      </div>
    </div>
  );
}
