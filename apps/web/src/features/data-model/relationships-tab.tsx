'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Skeleton, toast } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { errText, useInvalidate, type AdminObject } from './admin-model';

export type ManyToMany = { junction: string; source: string; target: string; sourceField?: string; targetField?: string };

/** Many-to-many links between this object and another. The API creates the junction object itself. */
export function RelationshipsTab({ object, allObjects }: { object: AdminObject; allObjects: AdminObject[] }) {
  const t = useTranslations('dataModel.m2m');
  const invalidate = useInvalidate();
  const list = useQuery({ queryKey: qk(getTenant(), 'metadata', 'many-to-many'), queryFn: async () => (await api.get<{ data: ManyToMany[] }>('/metadata/many-to-many')).data });
  const [target, setTarget] = useState('');
  const [junction, setJunction] = useState('');
  const label = (apiName: string) => allObjects.find((o) => o.apiName === apiName)?.labelPlural ?? apiName;
  const mine = (list.data ?? []).filter((m) => m.source === object.apiName || m.target === object.apiName);

  const create = useMutation({
    mutationFn: () => api.post('/metadata/many-to-many', { source: object.apiName, target, ...(junction.trim() ? { junction: junction.trim() } : {}) }),
    onSuccess: async () => {
      await invalidate('metadata');
      toast({ title: t('created'), variant: 'success' });
      setTarget('');
      setJunction('');
    },
  });

  return (
    <div className="flex flex-col gap-4">
      {list.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      {!list.isLoading && mine.length === 0 ? <p className="text-fg-muted">{t('none')}</p> : null}
      {mine.length > 0 && (
        <Card className="divide-y divide-border p-0" aria-label={t('existing')}>
          {mine.map((m) => (
            <div key={m.junction} className="flex items-center justify-between px-4 py-2">
              <span>{label(m.source)} ↔ {label(m.target)}</span>
              <span className="text-fg-muted">{m.junction}</span>
            </div>
          ))}
        </Card>
      )}
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('new', { object: object.labelPlural })}</h3>
        <p className="text-sm text-fg-muted">{t('hint')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('target')}>
            {(id) => <Select id={id} value={target || undefined} placeholder={t('choose')} onValueChange={setTarget} options={allObjects.filter((o) => o.isActive).map((o) => ({ value: o.apiName, label: o.labelPlural }))} />}
          </Field>
          <Field label={t('junction')} hint={t('junctionHint')}>{(id) => <Input id={id} value={junction} onChange={(e) => setJunction(e.target.value)} />}</Field>
        </div>
        {create.error ? <Banner tone="danger">{errText(create.error)}</Banner> : null}
        <div><Button variant="primary" disabled={!target || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </Card>
    </div>
  );
}
