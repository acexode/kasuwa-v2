'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Select } from '@kasuwa/ui';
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
  const stages = (selectFields.find((f) => f.apiName === field)?.options ?? []).map((o) => ({ value: o.value, label: o.label, color: o.color }));

  const toolbar = (
    <>
      <Select aria-label={t('object')} placeholder={t('object')} value={object} onValueChange={(v) => { setObject(v); setField(''); }} options={(objects.data ?? []).filter((o) => o.isActive).map((o) => ({ value: o.apiName, label: o.labelSingular }))} className="w-44" />
      <Select aria-label={t('field')} placeholder={t('field')} value={field} onValueChange={setField} disabled={!object} options={selectFields.map((f) => ({ value: f.apiName, label: f.label }))} className="w-44" />
    </>
  );
  const objLabel = objects.data?.find((o) => o.apiName === object)?.labelSingular;
  const fieldLabel = selectFields.find((f) => f.apiName === field)?.label;
  if (object && field) return <BlueprintEditor key={`${object}.${field}`} object={object} field={field} stages={stages} title={t('pageTitle', { name: `${objLabel} · ${fieldLabel}` })} toolbar={toolbar} />;
  return (
    <div className="flex h-full flex-col bg-surface">
      <header className="flex min-h-[60px] flex-wrap items-center gap-2.5 border-b border-ring px-6 py-2 [--k-ctl-h:36px]">
        <div className="flex min-w-0 flex-1 flex-col"><h1 className="text-[18px] font-semibold">{t('title')}</h1><span className="text-[12.5px] text-slate">{t('intro')}</span></div>
        {toolbar}
      </header>
    </div>
  );
}
