'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Select, Skeleton } from '@kasuwa/ui';
import { shortDay } from '@/features/relay/detail-ui';
import { Pill, type PillTone } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { useApprovalProcesses, useApprovalState, useRecordRuns, useSubmitApproval } from './use-record-approval';

const eyebrow = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';
const TONE: Record<string, PillTone> = { APPROVED: 'jade', PENDING: 'champagne', REJECTED: 'critical', RECALLED: 'neutral', COMPLETED: 'jade', ENQUEUED: 'champagne', RUNNING: 'champagne', WAITING: 'champagne', FAILED: 'critical', STOPPED: 'neutral' };

/** On a record: where its approval stands, a way to submit it, and the workflows that have run on it. */
export function RecordApprovalCard({ object, recordId, readOnly }: { object: string; recordId: string; readOnly?: boolean }) {
  const t = useTranslations('w24d.approval');
  const locale = useLocale();
  const state = useApprovalState(object, recordId);
  const processes = useApprovalProcesses(object);
  const runs = useRecordRuns(object, recordId);
  const submit = useSubmitApproval(object, recordId);
  const [processId, setProcessId] = useState<string | null>(null);
  const chosen = processId ?? processes.data?.[0]?.id;
  const pending = state.data?.status === 'PENDING';

  return (
    <section aria-label={t('title')} className="flex flex-col gap-3 border-b border-divider pb-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[16px] font-semibold">{t('title')}</span>
        {state.data ? <Pill tone={TONE[state.data.status] ?? 'neutral'}>{t(`status.${state.data.status}`)}</Pill> : null}
      </div>
      {state.isLoading || processes.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      {state.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      {state.data ? (
        <p className="m-0 text-[13px] text-slate-strong">{t(`explain.${state.data.status}`)}</p>
      ) : processes.data && !processes.data.length ? (
        <p className="m-0 text-[13px] text-slate">{t('noProcess')}</p>
      ) : processes.data ? (
        <div className="flex flex-col gap-2">
          <Select aria-label={t('process')} value={chosen} onValueChange={setProcessId} options={processes.data.map((p) => ({ value: p.id, label: t('processLabel', { name: p.name, n: p.steps }) }))} />
          <Button variant="secondary" disabled={readOnly || !chosen || pending} loading={submit.isPending}
            onClick={() => submit.mutate({ processId: chosen! }, { onSuccess: () => notify.success(t('submitted')), onError: (e) => notify.error(e, t('failed')) })}>{t('submit')}</Button>
        </div>
      ) : null}
      {/* Workflow runs need the WORKFLOWS flag; without it the API answers 403 and the section is left out. */}
      {runs.error ? null : <div className="flex flex-col gap-1.5 pt-1">
        <span className={eyebrow}>{t('runs')}</span>
        {runs.isLoading ? <Skeleton className="h-12 w-full" /> : null}
        {runs.data && !runs.data.length ? <p className="m-0 text-[13px] text-slate">{t('noRuns')}</p> : null}
        {(runs.data ?? []).map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-2" title={r.error ?? undefined}>
            <span className="min-w-0"><span className="block truncate text-[14px] font-medium">{r.workflowName}</span><span className="block truncate text-[12px] text-slate">{r.startedAt ? shortDay(r.startedAt, locale) : '—'} · {r.triggerType}</span></span>
            <Pill tone={TONE[r.status] ?? 'neutral'}>{t(`run.${r.status}`)}</Pill>
          </div>
        ))}
      </div>}
    </section>
  );
}
