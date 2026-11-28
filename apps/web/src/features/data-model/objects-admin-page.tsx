'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Skeleton, Switch, Tag, toast } from '@kasuwa/ui';
import { ApiError, api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { SettingsPage } from '@/features/settings/chrome';
import type { AdminObject } from './admin-model';

export type { AdminObject } from './admin-model';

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
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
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
    <SettingsPage
      wide
      title={t('title')}
      description={t('listLead')}
      actions={<Link href={`/${tenant}/settings/data-model/overview`}><Button variant="secondary" className="!h-10 !rounded-control">{t('overview.link')}</Button></Link>}
    >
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
      <div className="flex items-center gap-3">
        <Input aria-label={t('search')} placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Switch label={t('showInactive')} checked={showInactive} onCheckedChange={setShowInactive} />
      </div>
      {objects.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      <div role="table" className="border-t border-ring">
        {(objects.data ?? []).filter((o) => (showInactive || o.isActive) && `${o.labelPlural} ${o.apiName}`.toLowerCase().includes(search.trim().toLowerCase())).map((o) => (
          <Link key={o.id} href={`/${tenant}/settings/data-model/${o.id}`} className="flex items-center justify-between gap-3 border-b border-divider px-4 py-3 text-fg no-underline hover:bg-seg-track">
            <span className="min-w-0 truncate text-sm font-semibold">{o.labelPlural} <span className="font-mono text-xs font-normal text-slate">{o.apiName}</span></span>
            <span className="flex items-center gap-2">
              <span className="text-sm text-slate">{t('fieldCount', { n: o.fields.filter((f) => f.isActive).length })}</span>
              {!o.isActive ? <Tag color="red">{t('inactive')}</Tag> : null}
              <Tag color={o.isCustom ? 'purple' : 'gray'}>{o.isCustom ? t('custom') : t('standard')}</Tag>
            </span>
          </Link>
        ))}
      </div>
    </SettingsPage>
  );
}
