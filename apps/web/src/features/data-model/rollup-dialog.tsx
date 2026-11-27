'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, Field, Input, Select, toast } from '@kasuwa/ui';
import { FilterBar } from '@/features/views/filter-builder';
import { api } from '@/lib/api';
import type { FieldMetadata, Filter } from '@/lib/contracts';
import { errText, NUMERIC_TYPES, relationsTo, ROLLUP_OPS, useInvalidate, type AdminObject } from './admin-model';

const slug = (s: string) => s.trim().replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^[A-Z]/, (c) => c.toLowerCase());

/** The request body for a rollup field (pure; exported for tests). */
export function rollupBody(v: { apiName: string; label: string; childObject: string; relationField: string; op: string; field: string; filter: Filter }) {
  return {
    apiName: v.apiName, label: v.label, stored: true,
    rollup: { childObject: v.childObject, relationField: v.relationField, op: v.op, ...(v.op !== 'count' && v.field ? { field: v.field } : {}), ...(Object.keys(v.filter).length ? { filter: v.filter } : {}) },
  };
}

/** Rollup field: count/sum/avg/min/max over the child records that point at this object, optionally filtered. */
export function RollupDialog({ object, allObjects, onClose }: { object: AdminObject; allObjects: AdminObject[]; onClose: () => void }) {
  const t = useTranslations('dataModel.rollup');
  const invalidate = useInvalidate();
  const [v, setV] = useState({ apiName: '', label: '', childObject: '', relationField: '', op: 'count', field: '', filter: {} as Filter });
  const children = allObjects.filter((o) => o.isActive && relationsTo(o, object.apiName).length > 0);
  const child = allObjects.find((o) => o.apiName === v.childObject);
  const relations = child ? relationsTo(child, object.apiName) : [];
  const numeric = (child?.fields ?? []).filter((f) => f.isActive && NUMERIC_TYPES.has(f.type));

  const save = useMutation({
    mutationFn: () => api.post(`/metadata/objects/${object.id}/rollup-fields`, rollupBody(v)),
    onSuccess: async () => { await invalidate('metadata'); toast({ title: t('created'), variant: 'success' }); onClose(); },
  });
  const ready = v.apiName && v.label && v.childObject && v.relationField && (v.op === 'count' || v.field);

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      description={t('description', { object: object.labelSingular })}
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>{t('create')}</Button></>}
    >
      <div className="flex flex-col gap-3">
        {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
        {children.length === 0 ? <Banner tone="info">{t('noChildren')}</Banner> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('label')}>{(id) => <Input id={id} value={v.label} onChange={(e) => setV({ ...v, label: e.target.value, apiName: v.apiName && v.apiName !== slug(v.label) ? v.apiName : slug(e.target.value) })} />}</Field>
          <Field label={t('apiName')}>{(id) => <Input id={id} value={v.apiName} onChange={(e) => setV({ ...v, apiName: e.target.value })} />}</Field>
          <Field label={t('childObject')}>{(id) => <Select id={id} value={v.childObject || undefined} placeholder={t('choose')} onValueChange={(o) => setV({ ...v, childObject: o, relationField: '', field: '', filter: {} })} options={children.map((o) => ({ value: o.apiName, label: o.labelPlural }))} />}</Field>
          <Field label={t('relationField')}>{(id) => <Select id={id} value={v.relationField || undefined} placeholder={t('choose')} disabled={!child} onValueChange={(r) => setV({ ...v, relationField: r })} options={relations.map((f) => ({ value: f.apiName, label: f.label }))} />}</Field>
          <Field label={t('op')}>{(id) => <Select id={id} value={v.op} onValueChange={(o) => setV({ ...v, op: o, field: '' })} options={ROLLUP_OPS.map((o) => ({ value: o, label: t(`ops.${o}`) }))} />}</Field>
          {v.op !== 'count' && (
            <Field label={t('field')}>{(id) => <Select id={id} value={v.field || undefined} placeholder={t('choose')} onValueChange={(f) => setV({ ...v, field: f })} options={numeric.map((f) => ({ value: f.apiName, label: f.label }))} />}</Field>
          )}
        </div>
        {child && (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t('filter')}</span>
            <FilterBar fields={child.fields as unknown as FieldMetadata[]} value={v.filter} onChange={(f) => setV({ ...v, filter: f })} />
          </div>
        )}
      </div>
    </Dialog>
  );
}
