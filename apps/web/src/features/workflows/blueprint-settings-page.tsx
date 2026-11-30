'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Select } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, ObjectMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useObjectMeta } from '@/features/objects/use-object';
import { SettingsPage } from '@/features/settings/chrome';
import { BlueprintEditor } from './blueprint-editor-page';

/** Settings > Blueprints: pick an object and one of its select fields, then edit which stage changes are allowed. */
export function BlueprintSettingsPage() {
  const t = useTranslations('dataSettings.blueprints');
  const objects = useQuery({ queryKey: qk(getTenant(), 'metadata', 'objects'), queryFn: () => api.get<ListResponse<ObjectMetadata>>('/metadata/objects'), select: (r) => r.data });
  const [object, setObject] = useState('');
  const [field, setField] = useState('');
  const list = (objects.data ?? []).filter((o) => o.isActive);
  // Deals and their stage are what most teams gate, so start there when both exist.
  useEffect(() => {
    if (!object && list.length) setObject(list.find((o) => o.apiName === 'opportunity')?.apiName ?? list[0]!.apiName);
  }, [object, list]);
  const meta = useObjectMeta(object);
  const selectFields = (meta.data?.fields ?? []).filter((f) => f.type === 'SELECT');
  useEffect(() => {
    if (object && !field && selectFields.length) setField(selectFields.find((f) => f.apiName === 'stage')?.apiName ?? selectFields[0]!.apiName);
  }, [object, field, selectFields]);
  const stages = (selectFields.find((f) => f.apiName === field)?.options ?? []).map((o) => ({ value: o.value, label: o.label, color: o.color }));

  const toolbar = (
    <>
      <Select aria-label={t('object')} placeholder={t('object')} value={object} onValueChange={(v) => { setObject(v); setField(''); }} options={list.map((o) => ({ value: o.apiName, label: o.labelPlural }))} className="w-44" />
      <Select aria-label={t('field')} placeholder={t('field')} value={field} onValueChange={setField} disabled={!object} options={selectFields.map((f) => ({ value: f.apiName, label: f.label }))} className="w-48" />
    </>
  );
  return (
    <SettingsPage wide title={t('title')} description={t('intro')}>
      {object && field && stages.length ? (
        <BlueprintEditor key={`${object}.${field}`} object={object} field={field} stages={stages} toolbar={toolbar} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">{toolbar}</div>
          {object && meta.data && selectFields.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('noFields')}</p> : null}
        </>
      )}
    </SettingsPage>
  );
}
