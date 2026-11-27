'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Banner, Button, EmptyState, Skeleton } from '@kasuwa/ui';
import { useWfMutation, useWfQuery, wfApi, type RunStatus } from './api';

const tone = (s: string) => (s === 'COMPLETED' ? 'accent' : s === 'FAILED' ? 'danger' : s === 'WAITING' ? 'primary' : 'neutral') as 'accent' | 'danger' | 'primary' | 'neutral';

function RunDetail({ runId }: { runId: string }) {
  const t = useTranslations('workflows');
  const run = useWfQuery(['run', runId], () => wfApi.run(runId));
  const stop = useWfMutation(() => wfApi.stopRun(runId), [['run', runId]]);
  const retry = useWfMutation(() => wfApi.retryRun(runId), [['run', runId]]);
  if (run.isLoading) return <Skeleton className="h-32 w-full" />;
  const r = run.data;
  if (!r) return null;
  const steps = Object.entries(r.state?.steps ?? {});
  return (
    <div className="flex flex-col gap-3 p-4" data-testid="run-detail">
      <div className="flex items-center gap-2">
        <Badge tone={tone(r.status)}>{t(`runStatus.${r.status}`)}</Badge>
        <span className="text-sm text-fg-muted">{r.triggerType}</span>
        <div className="flex-1" />
        {(r.status === 'RUNNING' || r.status === 'WAITING' || r.status === 'ENQUEUED') && <Button size="sm" variant="secondary" onClick={() => stop.mutate()}>{t('runs.stop')}</Button>}
        {r.status === 'FAILED' && <Button size="sm" onClick={() => retry.mutate()}>{t('runs.retry')}</Button>}
      </div>
      {r.error && <Banner tone="danger">{r.error}</Banner>}
      <ol className="flex flex-col gap-2">
        {steps.map(([sid, s]) => (
          <li key={sid} className="rounded-md border border-border p-3">
            <div className="flex items-center gap-2">
              <span className="font-medium">{sid}</span>
              <Badge tone={tone(s.status === 'SUCCESS' ? 'COMPLETED' : s.status)}>{s.status}</Badge>
              <span className="text-xs text-fg-subtle">{t('runs.attempts', { n: s.attempts })}</span>
            </div>
            {s.error && <p className="text-sm text-danger">{s.error}</p>}
            {s.output !== undefined && <pre className="mt-1 max-h-40 overflow-auto rounded bg-surface-hover p-2 text-xs">{JSON.stringify(s.output, null, 2)}</pre>}
            {s.logs.length > 0 && <pre className="mt-1 text-xs text-fg-muted">{s.logs.join('\n')}</pre>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function RunsPage({ workflowId }: { workflowId: string }) {
  const t = useTranslations('workflows');
  const [status, setStatus] = useState<RunStatus | undefined>();
  const [selected, setSelected] = useState<string | null>(null);
  const runs = useWfQuery(['runs', workflowId, status ?? 'all'], () => wfApi.runs(workflowId, status));
  return (
    <div className="flex h-full">
      <div className="w-96 shrink-0 overflow-y-auto border-r border-border">
        <div className="flex flex-wrap gap-1 p-3">
          {([undefined, 'FAILED', 'WAITING', 'RUNNING', 'COMPLETED'] as (RunStatus | undefined)[]).map((s) => (
            <Button key={s ?? 'all'} size="sm" variant={s === status ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>{s ? t(`runStatus.${s}`) : t('runs.all')}</Button>
          ))}
        </div>
        {runs.isLoading && <Skeleton className="m-3 h-24" />}
        {runs.data?.length === 0 && <EmptyState title={t('runs.empty')} />}
        <ul>
          {runs.data?.map((r) => (
            <li key={r.id}>
              <button className={`flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-hover ${selected === r.id ? 'bg-surface-active' : ''}`} onClick={() => setSelected(r.id)}>
                <Badge tone={tone(r.status)}>{t(`runStatus.${r.status}`)}</Badge>
                <span className="flex-1 truncate text-sm">{r.startedAt ? new Date(r.startedAt).toLocaleString() : r.id.slice(0, 8)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto">{selected ? <RunDetail runId={selected} /> : <EmptyState title={t('runs.pick')} />}</div>
    </div>
  );
}
