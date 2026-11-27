'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, EmptyState, Skeleton } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { wfApi, type WorkflowRun } from './api';

const MAX_WORKFLOWS = 8;
const MAX_RUNS = 5;

type RecordRun = WorkflowRun & { workflowName: string };

/** Does this run's trigger payload point at the record? */
export function runTouchesRecord(run: WorkflowRun, recordId: string): boolean {
  const trig = run.state?.trigger as { recordId?: string; recordIds?: string[] } | undefined;
  return trig?.recordId === recordId || !!trig?.recordIds?.includes(recordId);
}

/**
 * Recent workflow runs that were triggered for this record. There is no per-record runs route yet, so this scans the
 * latest runs of the most recently active workflows (bounded) and keeps the ones whose trigger names the record.
 */
export function useRecordRuns(recordId: string, workflowId?: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'wf', 'record-runs', recordId, workflowId ?? 'all'),
    queryFn: async (): Promise<RecordRun[]> => {
      const all = await wfApi.workflows();
      const wfs = (workflowId ? all.filter((w) => w.id === workflowId) : all).slice(0, MAX_WORKFLOWS);
      const out: RecordRun[] = [];
      for (const w of wfs) {
        const runs = (await wfApi.runs(w.id)).slice(0, MAX_RUNS);
        const full = await Promise.all(runs.map((r) => wfApi.run(r.id)));
        out.push(...full.filter((r) => runTouchesRecord(r, recordId)).map((r) => ({ ...r, workflowName: w.name })));
      }
      return out.sort((a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')));
    },
  });
}

const tone = (s: string) => (s === 'COMPLETED' ? 'accent' : s === 'FAILED' ? 'danger' : s === 'WAITING' ? 'primary' : 'neutral') as 'accent' | 'danger' | 'primary' | 'neutral';

/** WORKFLOW_RUNS widget: what automations ran on this record, with status and a link to the run log. */
export function WorkflowRunsWidget({ widget, recordId, editing }: WidgetProps) {
  const t = useTranslations('workflows');
  const f = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const runs = useRecordRuns(recordId, typeof widget.config.workflowId === 'string' && widget.config.workflowId ? widget.config.workflowId : undefined);
  if (editing) return <p className="text-sm text-fg-muted">{t('recordRuns.title')}</p>;
  if (runs.isPending) return <Skeleton className="h-16 w-full" />;
  if (runs.error) return <p className="text-sm text-danger">{runs.error.message}</p>;
  if (!runs.data.length) return <EmptyState title={t('recordRuns.empty')} description={t('recordRuns.emptyHint')} />;
  return (
    <ul className="flex flex-col divide-y divide-border" aria-label={t('recordRuns.title')}>
      {runs.data.map((r) => (
        <li key={r.id} className="flex items-center gap-2 py-2 text-sm">
          <Badge tone={tone(r.status)}>{t(`runStatus.${r.status}`)}</Badge>
          <Link href={`/${tenant}/workflows/${r.workflowId}/runs`} className="min-w-0 flex-1 truncate font-medium hover:underline">{r.workflowName}</Link>
          <span className="text-fg-muted">{r.startedAt ? f.relative(r.startedAt) : '–'}</span>
        </li>
      ))}
    </ul>
  );
}
