'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, Input, Skeleton } from '@kasuwa/ui';
import { WIDGET_TYPES, type LayoutWidget } from '@/features/layouts/types';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { closeSidePanel } from '@/shell/registry/side-panels';
import { FieldEditor, isEditable, toDraftText, toStoredValue } from './field-editors';
import { FieldsWidget } from './field-widgets';
import { recordLabel } from './record-label';

const previewWidget: LayoutWidget = { id: 'preview', type: WIDGET_TYPES[0], title: '', config: {}, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 };

export type RecordPreviewProps = { object: string; id: string; tenant?: string };

/** Side-panel `record.preview`: open a record from a list without leaving it. Fields are editable inline. */
export function RecordPreviewPanel({ object, id }: RecordPreviewProps) {
  const t = useTranslations('recordPage.record');
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  if (meta.error || rec.error) return <Banner tone="danger" className="m-4">{(meta.error ?? rec.error)!.message}</Banner>;
  if (!meta.data || !rec.data) return <div className="flex flex-col gap-3 p-4" aria-busy><Skeleton className="h-6 w-1/2" /><Skeleton className="h-32 w-full" /></div>;
  const objectMeta = { ...meta.data, fields: meta.data.fields as FieldMetadata[] };
  return (
    <div className="flex flex-col gap-3 p-4">
      <h2 className="text-lg font-semibold">{recordLabel(meta.data, rec.data, id.slice(0, 8))}</h2>
      <FieldsWidget widget={previewWidget} object={object} objectMeta={objectMeta} recordId={id} record={rec.data} />
      <p className="text-xs text-fg-subtle">{t('previewHint')}</p>
    </div>
  );
}

export type QuickCreateProps = { object: string; defaults?: Record<string, unknown> };

/** Side-panel `record.create`: the object's editable fields in a form; creates the record and closes. */
export function QuickCreatePanel({ object, defaults }: QuickCreateProps) {
  const t = useTranslations('recordPage.record');
  const meta = useObjectMeta(object);
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>(defaults ?? {});
  const create = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<RecordRow>>(`/records/${object}`, values)).data,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object, 'list') });
      notify.success(t('created'));
      closeSidePanel();
      return r;
    },
    onError: (e) => notify.error(e),
  });
  if (meta.error) return <Banner tone="danger" className="m-4">{meta.error.message}</Banner>;
  if (!meta.data) return <Skeleton className="m-4 h-40" />;
  // Required fields first, then the first few optional ones: a "quick" form, not the whole record.
  const editable = (meta.data.fields as FieldMetadata[]).filter(isEditable);
  const fields = [...editable.filter((f) => !f.isNullable), ...editable.filter((f) => f.isNullable).slice(0, 6)];
  return (
    <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }} aria-label={t('quickCreate', { object: meta.data.labelSingular })}>
      {fields.map((f) => (
        <QuickField key={f.id} field={f} value={values[f.apiName]} onChange={(v) => setValues((s) => ({ ...s, [f.apiName]: v }))} />
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={closeSidePanel}>{t('cancel')}</Button>
        <Button type="submit" disabled={create.isPending}>{t('create')}</Button>
      </div>
    </form>
  );
}

const INSTANT_TYPES = new Set(['BOOLEAN', 'SELECT', 'MULTI_SELECT', 'CURRENCY', 'RELATION']);

/** Form control for the quick-create panel: typed text goes through the same conversions as inline edits. */
function QuickField({ field, value, onChange }: { field: FieldMetadata; value: unknown; onChange: (v: unknown) => void }) {
  const t = useTranslations('recordPage.fields');
  const labels = { first: t('firstName'), last: t('lastName'), empty: t('empty') };
  const [text, setText] = useState(toDraftText(field, value));
  if (INSTANT_TYPES.has(field.type)) {
    return <Field label={field.label}>{() => <FieldEditor field={field} value={value} onCommit={onChange} onCancel={() => undefined} labels={labels} />}</Field>;
  }
  if (field.type === 'FULL_NAME') {
    const n = (value ?? {}) as { firstName?: string; lastName?: string };
    return (
      <Field label={field.label}>
        {() => (
          <div className="flex gap-1">
            <Input aria-label={labels.first} value={n.firstName ?? ''} onChange={(e) => onChange({ ...n, firstName: e.target.value })} />
            <Input aria-label={labels.last} value={n.lastName ?? ''} onChange={(e) => onChange({ ...n, lastName: e.target.value })} />
          </div>
        )}
      </Field>
    );
  }
  const type = field.type === 'NUMBER' || field.type === 'NUMERIC' ? 'number' : field.type === 'DATE' ? 'date' : field.type === 'DATE_TIME' ? 'datetime-local' : field.type === 'EMAILS' ? 'email' : field.type === 'LINKS' ? 'url' : 'text';
  return (
    <Field label={field.label}>
      {(id) => <Input id={id} type={type} value={text} onChange={(e) => { setText(e.target.value); onChange(toStoredValue(field, e.target.value, value)); }} />}
    </Field>
  );
}

export { toStoredValue };
