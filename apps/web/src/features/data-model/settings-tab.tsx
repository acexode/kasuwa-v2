'use client';

import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Switch, Textarea, toast } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { FormulaRecomputeCard } from '@/features/w24d/data-model/formula-recompute-card';
import { errText, useInvalidate, type AdminObject } from './admin-model';

type ObjectDetail = AdminObject & { description?: string | null; icon?: string | null };

/** Object-level settings: labels, description, icon, which field is the record title, active state, and deleting a custom object. */
export function ObjectSettingsTab({ object }: { object: ObjectDetail }) {
  const t = useTranslations('dataModel.objectSettings');
  const invalidate = useInvalidate();
  const confirm = useConfirm();
  const router = useRouter();
  const [d, setD] = useState({
    labelSingular: object.labelSingular, labelPlural: object.labelPlural, description: object.description ?? '', icon: object.icon ?? '',
    labelIdentifierField: object.labelIdentifierField ?? '', isActive: object.isActive,
  });
  const dirty = d.labelSingular !== object.labelSingular || d.labelPlural !== object.labelPlural || d.description !== (object.description ?? '') ||
    d.icon !== (object.icon ?? '') || d.labelIdentifierField !== (object.labelIdentifierField ?? '') || d.isActive !== object.isActive;
  const save = useMutation({
    mutationFn: () => api.patch(`/metadata/objects/${object.id}`, {
      labelSingular: d.labelSingular.trim(), labelPlural: d.labelPlural.trim(), description: d.description.trim() || null,
      icon: d.icon.trim() || null, isActive: d.isActive, ...(d.labelIdentifierField ? { labelIdentifierField: d.labelIdentifierField } : {}),
    }),
    onSuccess: async () => { await invalidate('metadata'); toast({ title: t('saved'), variant: 'success' }); },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/metadata/objects/${object.id}`),
    onSuccess: async () => { await invalidate('metadata'); router.push(`/${getTenant() ?? ''}/settings/data-model`); },
  });
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('singular')}>{(id) => <Input id={id} value={d.labelSingular} onChange={(e) => setD({ ...d, labelSingular: e.target.value })} />}</Field>
          <Field label={t('plural')}>{(id) => <Input id={id} value={d.labelPlural} onChange={(e) => setD({ ...d, labelPlural: e.target.value })} />}</Field>
        </div>
        <Field label={t('description')}>{(id) => <Textarea id={id} rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('icon')} hint={t('iconHint')}>{(id) => <Input id={id} value={d.icon} onChange={(e) => setD({ ...d, icon: e.target.value })} />}</Field>
          <Field label={t('titleField')} hint={t('titleFieldHint')}>
            {(id) => <Select id={id} value={d.labelIdentifierField || '_none'} onValueChange={(v) => setD({ ...d, labelIdentifierField: v === '_none' ? '' : v })}
              options={[{ value: '_none', label: '-' }, ...object.fields.filter((f) => f.isActive && ['TEXT', 'FULL_NAME', 'NUMBER'].includes(f.type)).map((f) => ({ value: f.apiName, label: f.label }))]} />}
          </Field>
        </div>
        <Switch label={t('active')} checked={d.isActive} onCheckedChange={(v) => setD({ ...d, isActive: v })} />
        {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
        <div><Button variant="primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button></div>
      </Card>
      <FormulaRecomputeCard object={object} />
      {object.isCustom ? (
        <Card className="flex flex-col gap-2 border-danger">
          <h3 className="font-semibold text-danger">{t('dangerTitle')}</h3>
          <p className="text-sm text-fg-muted">{t('dangerBody')}</p>
          {remove.error ? <Banner tone="danger">{errText(remove.error)}</Banner> : null}
          <div><Button variant="danger" onClick={async () => { if (await confirm({ title: t('deleteConfirm', { name: object.labelPlural }), danger: true })) remove.mutate(); }}>{t('delete')}</Button></div>
        </Card>
      ) : null}
    </div>
  );
}
