'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useLeaveGuard } from '@/lib/use-leave-guard';
import { Button, Field, Skeleton } from '@kasuwa/ui';
import { FieldInput } from '@/features/fields/field-input';
import { createFields } from '@/features/fields/targets';
import { useObjectMeta } from '@/features/objects/use-object';
import { ApiError } from '@/lib/api';
import type { FieldMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { closeSidePanel, sidePanelBack } from '@/shell/registry/side-panels';
import { useCreateRecord } from './create-record';
import { useOpenRecord } from './open-created';
import { LoadError } from '@/shell/load-error';
import { DuplicateWarning } from '@/features/w24d/records/duplicate-warning';

export type CreateRecordPanelProps = { object: string; defaults?: Record<string, unknown> };

/** One field of the form. The typed editor commits on Enter/blur; it is rebuilt after each commit so it can commit again. */
function FormField({ field, value, error, onChange }: { field: FieldMetadata; value: unknown; error?: string; onChange: (v: unknown) => void }) {
  const [gen, setGen] = useState(0);
  return (
    <Field label={field.label} error={error}>
      {() => <FieldInput key={gen} field={field} value={value} autoFocus={false} onCommit={(v) => { onChange(v); setGen((g) => g + 1); }} onCancel={() => setGen((g) => g + 1)} />}
    </Field>
  );
}

/** Side-panel form: required fields first, then the first optional ones. Saving opens the new record in place of the form. */
export default function CreateRecordPanel({ object, defaults }: CreateRecordPanelProps) {
  const t = useTranslations('actions');
  const meta = useObjectMeta(object);
  const [values, setValues] = useState<Record<string, unknown>>(defaults ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useCreateRecord(object, { open: false });
  const openRecord = useOpenRecord();
  useLeaveGuard(JSON.stringify(values) !== JSON.stringify(defaults ?? {}) && !create.isSuccess);

  if (meta.error) return <LoadError error={meta.error} onRetry={() => void meta.refetch()} className="m-4" />;
  if (!meta.data) return <Skeleton className="m-4 h-40" />;
  const editable = createFields(meta.data.fields as FieldMetadata[]);
  const fields = [...editable.filter((f) => !f.isNullable), ...editable.filter((f) => f.isNullable).slice(0, 8)];

  const submit = async () => {
    setErrors({});
    try {
      const body = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined));
      const rec = await create.mutateAsync(body);
      notify.success(t('created', { object: meta.data!.labelSingular }));
      closeSidePanel();
      openRecord(object, rec.id);
    } catch (e) {
      if (e instanceof ApiError && e.isValidation) setErrors(Object.fromEntries(e.errors.map((x) => [x.field, x.message])));
      else notify.error(e);
    }
  };

  return (
    <form
      className="flex flex-col gap-3 p-4"
      aria-label={t('formTitle', { object: meta.data.labelSingular })}
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}
    >
      {fields.map((f) => (
        <FormField key={f.id} field={f} value={values[f.apiName]} error={errors[f.apiName]} onChange={(v) => setValues((s) => ({ ...s, [f.apiName]: v }))} />
      ))}
      <DuplicateWarning object={object} record={values} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={sidePanelBack}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>{t('save')}</Button>
      </div>
    </form>
  );
}
