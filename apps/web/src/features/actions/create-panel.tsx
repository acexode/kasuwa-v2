'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Field, Input, Skeleton } from '@kasuwa/ui';
import { FieldEditor, isEditable, toDraftText, toStoredValue } from '@/features/record-page/field-editors';
import { useObjectMeta } from '@/features/objects/use-object';
import { ApiError } from '@/lib/api';
import type { FieldMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { closeSidePanel, openSidePanel, sidePanelBack } from '@/shell/registry/side-panels';
import { useCreateRecord } from './create-record';

export type CreateRecordPanelProps = { object: string; defaults?: Record<string, unknown> };

const INSTANT = new Set(['BOOLEAN', 'SELECT', 'MULTI_SELECT', 'CURRENCY', 'RELATION']);

/** Side-panel form: required fields first, then the first optional ones. Saving opens the new record in place of the form. */
export default function CreateRecordPanel({ object, defaults }: CreateRecordPanelProps) {
  const t = useTranslations('actions');
  const meta = useObjectMeta(object);
  const [values, setValues] = useState<Record<string, unknown>>(defaults ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useCreateRecord(object, { open: false });

  if (meta.error) return <Banner tone="danger" className="m-4">{meta.error.message}</Banner>;
  if (!meta.data) return <Skeleton className="m-4 h-40" />;
  const editable = (meta.data.fields as FieldMetadata[]).filter(isEditable);
  const fields = [...editable.filter((f) => !f.isNullable), ...editable.filter((f) => f.isNullable).slice(0, 8)];

  const submit = async () => {
    setErrors({});
    try {
      const rec = await create.mutateAsync(values);
      notify.success(t('created', { object: meta.data!.labelSingular }));
      // Replace the form with the record itself.
      closeSidePanel();
      openSidePanel('record', { object, id: rec.id });
    } catch (e) {
      if (e instanceof ApiError && e.isValidation) setErrors(Object.fromEntries(e.errors.map((x) => [x.field, x.message])));
      else notify.error(e);
    }
  };

  return (
    <form className="flex flex-col gap-3 p-4" aria-label={t('formTitle', { object: meta.data.labelSingular })} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {fields.map((f) => (
        <CreateField key={f.id} field={f} value={values[f.apiName]} error={errors[f.apiName]} onChange={(v) => setValues((s) => ({ ...s, [f.apiName]: v }))} />
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={sidePanelBack}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>{t('save')}</Button>
      </div>
    </form>
  );
}

function CreateField({ field, value, error, onChange }: { field: FieldMetadata; value: unknown; error?: string; onChange: (v: unknown) => void }) {
  const t = useTranslations('actions');
  const labels = { first: t('firstName'), last: t('lastName'), empty: t('empty') };
  const [text, setText] = useState(toDraftText(field, value));
  if (INSTANT.has(field.type)) {
    return <Field label={field.label} error={error}>{() => <FieldEditor field={field} value={value} onCommit={onChange} onCancel={() => undefined} labels={labels} />}</Field>;
  }
  if (field.type === 'FULL_NAME') {
    const n = (value ?? {}) as { firstName?: string; lastName?: string };
    return (
      <Field label={field.label} error={error}>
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
    <Field label={field.label} error={error}>
      {(id) => <Input id={id} type={type} value={text} onChange={(e) => { setText(e.target.value); onChange(toStoredValue(field, e.target.value, value)); }} />}
    </Field>
  );
}
