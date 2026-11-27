'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field, Select } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, ObjectMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useQuery } from '@tanstack/react-query';
import { useObjectMeta } from '@/features/objects/use-object';
import { BlueprintEditor } from './blueprint-editor-page';

/** Settings > Blueprint: pick an object and one of its select fields, then edit that field's transitions. */
export function BlueprintSettingsPage() {
  const t = useTranslations('blueprint');
  const objects = useQuery({ queryKey: qk(getTenant(), 'metadata', 'objects'), queryFn: () => api.get<ListResponse<ObjectMetadata>>('/metadata/objects'), select: (r) => r.data });
  const [object, setObject] = useState('');
  const [field, setField] = useState('');
  const meta = useObjectMeta(object);
  const selectFields = (meta.data?.fields ?? []).filter((f) => f.type === 'SELECT');
  const stages = (selectFields.find((f) => f.apiName === field)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      <p className="text-fg-muted">{t('intro')}</p>
      <div className="flex gap-3">
        <Field label={t('object')} className="w-56">{(id) => <Select id={id} value={object} onValueChange={(v) => { setObject(v); setField(''); }} options={(objects.data ?? []).filter((o) => o.isActive).map((o) => ({ value: o.apiName, label: o.labelSingular }))} />}</Field>
        <Field label={t('field')} className="w-56">{(id) => <Select id={id} value={field} onValueChange={setField} disabled={!object} options={selectFields.map((f) => ({ value: f.apiName, label: f.label }))} />}</Field>
      </div>
      {object && field && <BlueprintEditor key={`${object}.${field}`} object={object} field={field} stages={stages} />}
    </div>
  );
}
