'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Field, Skeleton } from '@kasuwa/ui';
import { FieldInput } from '@/features/fields/field-input';
import { createFields } from '@/features/fields/targets';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { closeSidePanel } from '@/shell/registry/side-panels';
import { RecordHeader } from './record-header';
import { RecordTabs, useRecordLayout } from './record-tabs';

export type RecordPreviewProps = { object: string; id: string; tenant?: string };

/** Side-panel `record.preview`: the same record show as the full page, stacked for a narrow column. */
export function RecordPreviewPanel({ object, id }: RecordPreviewProps) {
  const meta = useObjectMeta(object);
  const rec = useRecord(object, id);
  const layout = useRecordLayout(meta.data, rec.data);
  if (meta.error || rec.error) return <Banner tone="danger" className="m-4">{(meta.error ?? rec.error)!.message}</Banner>;
  if (!meta.data || !rec.data || layout.isPending) return <div className="flex flex-col gap-3 p-4" aria-busy><Skeleton className="h-10 w-1/2" /><Skeleton className="h-32 w-full" /></div>;
  const objectMeta = { ...meta.data, fields: meta.data.fields as FieldMetadata[] };
  return (
    <div className="flex flex-col gap-3 p-4">
      <RecordHeader object={object} objectMeta={objectMeta} recordId={id} record={rec.data} variant="panel" />
      <RecordTabs object={object} objectMeta={objectMeta} recordId={id} record={rec.data} layout={layout.data} stacked />
    </div>
  );
}

export type QuickCreateProps = { object: string; defaults?: Record<string, unknown> };

/** A field in a form: the typed editor stays mounted, and is rebuilt after each commit so it can commit again. */
function FormField({ field, value, onChange }: { field: FieldMetadata; value: unknown; onChange: (v: unknown) => void }) {
  const [gen, setGen] = useState(0);
  return (
    <Field label={field.label}>
      {() => <FieldInput key={gen} field={field} value={value} autoFocus={false} onCommit={(v) => { onChange(v); setGen((g) => g + 1); }} onCancel={() => setGen((g) => g + 1)} />}
    </Field>
  );
}

/** Side-panel `record.create`: required fields first, then the first few optional ones; creates the record and closes. */
export function QuickCreatePanel({ object, defaults }: QuickCreateProps) {
  const t = useTranslations('recordPage.record');
  const meta = useObjectMeta(object);
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>(defaults ?? {});
  const create = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<RecordRow>>(`/records/${object}`, Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined)))).data,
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
  const editable = createFields(meta.data.fields as FieldMetadata[]);
  const fields = [...editable.filter((f) => !f.isNullable), ...editable.filter((f) => f.isNullable).slice(0, 8)];
  return (
    <form
      className="flex flex-col gap-3 p-4"
      onSubmit={(e) => { e.preventDefault(); create.mutate(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); create.mutate(); } }}
      aria-label={t('quickCreate', { object: meta.data.labelSingular })}
    >
      {fields.map((f) => (
        <FormField key={f.id} field={f} value={values[f.apiName]} onChange={(v) => setValues((s) => ({ ...s, [f.apiName]: v }))} />
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={closeSidePanel}>{t('cancel')}</Button>
        <Button type="submit" disabled={create.isPending}>{t('create')}</Button>
      </div>
    </form>
  );
}
