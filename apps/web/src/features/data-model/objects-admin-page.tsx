'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Banner, Breadcrumb, Button, Card, Field, Input, Skeleton, Tag, toast } from '@kasuwa/ui';
import { ApiError, api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';

export type AdminObject = {
  id: string; apiName: string; labelSingular: string; labelPlural: string; isCustom: boolean; isActive: boolean;
  fields: { id: string; apiName: string; label: string; type: string; isActive: boolean; isCustom: boolean; settings: Record<string, unknown> }[];
};

export const useAdminObjects = () =>
  useQuery({
    queryKey: qk(getTenant(), 'metadata', 'admin-objects'),
    queryFn: async () => (await api.get<{ data: AdminObject[] }>('/metadata/objects', { query: { includeInactive: 'true' } })).data,
  });

/** Objects list: create a custom object, open an object, see its status. */
export function ObjectsAdminPage() {
  const t = useTranslations('dataModel');
  const { tenant } = useParams<{ tenant: string }>();
  const qc = useQueryClient();
  const objects = useAdminObjects();
  const [form, setForm] = useState({ apiName: '', labelSingular: '', labelPlural: '' });
  const create = useMutation({
    mutationFn: () => api.post('/metadata/objects', form),
    onSuccess: () => {
      setForm({ apiName: '', labelSingular: '', labelPlural: '' });
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'metadata') });
      toast({ title: t('saved'), variant: 'success' });
    },
  });
  const err = create.error instanceof ApiError ? create.error : null;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><Breadcrumb items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {objects.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      <Card className="flex flex-col gap-3">
        <h2 className="font-medium">{t('newObject')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('apiName')} error={err?.fieldErrors?.apiName}>{(id) => <Input id={id} value={form.apiName} onChange={(e) => setForm({ ...form, apiName: e.target.value })} />}</Field>
          <Field label={t('labelSingular')}>{(id) => <Input id={id} value={form.labelSingular} onChange={(e) => setForm({ ...form, labelSingular: e.target.value })} />}</Field>
          <Field label={t('labelPlural')}>{(id) => <Input id={id} value={form.labelPlural} onChange={(e) => setForm({ ...form, labelPlural: e.target.value })} />}</Field>
        </div>
        <div><Button variant="primary" disabled={!form.apiName || !form.labelSingular || !form.labelPlural || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </Card>
      {objects.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      <Card className="divide-y divide-border p-0">
        {(objects.data ?? []).map((o) => (
          <Link key={o.id} href={`/${tenant}/settings/data-model/${o.id}`} className="flex items-center justify-between px-4 py-3 hover:bg-surface-hover">
            <span className="font-medium">{o.labelPlural} <span className="text-fg-muted">({o.apiName})</span></span>
            <Tag color={o.isCustom ? 'purple' : 'gray'}>{o.isCustom ? t('custom') : t('standard')}</Tag>
          </Link>
        ))}
      </Card>
    </div>
  );
}
