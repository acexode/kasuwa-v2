'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Dialog, RadioGroup, Select, Skeleton } from '@kasuwa/ui';
import { recordLabel } from '@/features/record-page/record-label';
import { useObjectMeta } from '@/features/objects/use-object';
import type { WorkflowSummary } from '@/features/workflows/api';
import { api, getTenant } from '@/lib/api';
import type { Filter, ItemResponse, ListResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { openSidePanel } from '@/shell/registry/side-panels';
import { LoadError } from '@/shell/load-error';

type Common = { open: boolean; onOpenChange: (o: boolean) => void; object: string; onDone?: () => void };

/** Merge 2..10 records into a chosen survivor (S3 dedup merge). */
export function MergeDialog({ open, onOpenChange, object, ids, onDone }: Common & { ids: string[] }) {
  const t = useTranslations('actions');
  const qc = useQueryClient();
  const meta = useObjectMeta(object);
  const [survivor, setSurvivor] = useState<string>(ids[0] ?? '');
  useEffect(() => { if (open) setSurvivor(ids[0] ?? ''); }, [open, ids]);
  const recs = useQuery({
    queryKey: qk(getTenant(), 'records', object, 'merge-candidates', ids),
    enabled: open && ids.length > 0,
    queryFn: async () => (await api.post<ListResponse<RecordRow>>(`/records/${object}/query`, { filter: { id: { in: ids } } as Filter, limit: 20 })).data,
  });
  const merge = useMutation({
    mutationFn: () => api.post(`/records/${object}/merge`, { survivorId: survivor, mergeIds: ids.filter((i) => i !== survivor) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object) });
      notify.success(t('merged', { count: ids.length }));
      onOpenChange(false);
      onDone?.();
      openSidePanel('record.preview', { object, id: survivor, tenant: getTenant() });
    },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('mergeTitle', { count: ids.length })}
      description={t('mergeBody')}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!survivor || merge.isPending} onClick={() => merge.mutate()}>{t('merge')}</Button></>}
    >
      {recs.isPending ? <Skeleton className="h-24 w-full" /> : (
        <RadioGroup
          aria-label={t('survivor')}
          value={survivor}
          onValueChange={setSurvivor}
          options={ids.map((id) => ({ value: id, label: recordLabel(meta.data, recs.data?.find((r) => r.id === id), id.slice(0, 8)) }))}
        />
      )}
    </Dialog>
  );
}

/** Start a manual-trigger workflow for the selected records. */
export function WorkflowDialog({ open, onOpenChange, object, ids, onDone }: Common & { ids: string[] }) {
  const t = useTranslations('actions');
  const [wf, setWf] = useState<string | null>(null);
  const list = useQuery({
    queryKey: qk(getTenant(), 'wf', 'manual-list'),
    enabled: open,
    queryFn: async () => (await api.get<ListResponse<WorkflowSummary>>('/workflows')).data.filter((w) => w.triggerType === 'manual' && w.activeVersionId),
  });
  const run = useMutation({
    mutationFn: () => api.post(`/workflows/${wf}/trigger`, { recordIds: ids, object }),
    onSuccess: () => { notify.success(t('workflowStarted', { count: ids.length })); onOpenChange(false); onDone?.(); },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('runWorkflowTitle', { count: ids.length })}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!wf || run.isPending} onClick={() => run.mutate()}>{t('run')}</Button></>}
    >
      {list.isPending ? <Skeleton className="h-10 w-full" /> : list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : !list.data?.length ? (
        <p className="text-base text-fg-muted">{t('noManualWorkflows')}</p>
      ) : (
        <Select aria-label={t('workflow')} value={wf ?? undefined} onValueChange={setWf} placeholder={t('chooseWorkflow')} options={list.data.map((w) => ({ value: w.id, label: w.name }))} />
      )}
    </Dialog>
  );
}

type Member = { id: string; name: string; email: string };

/** Set the owner of the selected records. */
export function AssignOwnerDialog({ open, onOpenChange, object, ids, onDone }: Common & { ids: string[] }) {
  const t = useTranslations('actions');
  const qc = useQueryClient();
  const [owner, setOwner] = useState<string | null>(null);
  const members = useQuery({
    queryKey: qk(getTenant(), 'members', 'directory'),
    enabled: open,
    queryFn: async () => (await api.get<ItemResponse<Member[]>>('/members/directory', { query: { limit: 100 } })).data,
  });
  const assign = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<{ succeeded: number }>>(`/bulk/${object}/update`, { ids, set: { ownerId: owner } })).data,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object) });
      notify.success(t('ownerAssigned', { count: r.succeeded }));
      onOpenChange(false);
      onDone?.();
    },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('assignOwnerTitle', { count: ids.length })}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!owner || assign.isPending} onClick={() => assign.mutate()}>{t('assign')}</Button></>}
    >
      {members.isPending ? <Skeleton className="h-10 w-full" /> : (
        <Select aria-label={t('owner')} value={owner ?? undefined} onValueChange={setOwner} placeholder={t('chooseOwner')} options={(members.data ?? []).map((m) => ({ value: m.id, label: m.name }))} />
      )}
    </Dialog>
  );
}
