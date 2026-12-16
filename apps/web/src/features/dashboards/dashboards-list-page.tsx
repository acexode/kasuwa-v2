'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Breadcrumb, Button, Card, Dialog, DropdownMenu, EmptyState, Input, Skeleton, PlusIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { BreadcrumbSlot, PageActions, PageTitle } from '@/shell/page-chrome';
import { ReportSchedulesSheet } from './report-schedules-sheet';

type Row = { id: string; title: string };

export function DashboardsListPage() {
  const t = useTranslations('dashboards');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = qk(getTenant(), 'dashboards');
  const list = useQuery({ queryKey: key, queryFn: async () => (await api.get<ListResponse<Row>>('/dashboards')).data });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [scheduling, setScheduling] = useState<Row | null>(null);
  const create = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<Row>>('/dashboards', { title: name.trim() })).data,
    onSuccess: (d) => router.push(`/${tenant}/dashboards/${d.id}`),
    onError: (e) => notify.error(e),
  });
  const dup = useMutation({ mutationFn: (id: string) => api.post(`/dashboards/${id}/duplicate`), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/dashboards/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });

  return (
    <div className="p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <PageTitle>{t('title')}</PageTitle>
      <PageActions><Button size="sm" variant="primary" leftIcon={<PlusIcon size={14} />} onClick={() => setCreating(true)}>{t('newDashboard')}</Button></PageActions>
      {list.isPending ? <Skeleton className="h-24 w-full" /> : !list.data?.length ? (
        <EmptyState title={t('emptyList')} description={t('emptyListHint')} action={<Button variant="primary" onClick={() => setCreating(true)}>{t('newDashboard')}</Button>} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.map((d) => (
            <li key={d.id}>
              <Card className="flex items-center justify-between p-3">
                <Link href={`/${tenant}/dashboards/${d.id}`} className="font-medium hover:underline">{d.title}</Link>
                <DropdownMenu align="end" trigger={<Button size="sm" variant="ghost" aria-label={t('menuFor', { name: d.title })}>…</Button>} items={[
                  { label: t('duplicate'), onSelect: () => dup.mutate(d.id) },
                  { label: t('emailSchedule'), onSelect: () => setScheduling(d) },
                  { label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('deleteTitle', { name: d.title }), confirmLabel: t('delete'), danger: true })) del.mutate(d.id); } },
                ]} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      {scheduling ? <ReportSchedulesSheet dashboardId={scheduling.id} dashboardTitle={scheduling.title} open onOpenChange={(o) => !o && setScheduling(null)} /> : null}
      <Dialog open={creating} onOpenChange={setCreating} title={t('newDashboard')} footer={<Button variant="primary" disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button>}>
        <Input autoFocus aria-label={t('name')} placeholder={t('name')} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && create.mutate()} />
      </Dialog>
    </div>
  );
}
