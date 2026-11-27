'use client';

import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { renderValue } from '@/features/objects/render-value';
import { useFormat } from '@/lib/preferences';
import type { FieldMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { FieldEditor, isEditable } from './field-editors';
import { relationTarget, RelationValue } from './relation-field';
import { useRecordUpdate } from './use-record-update';

/** One label + value row that turns into an editor on click. */
export function FieldRow({ object, recordId, field, value }: { object: string; recordId: string; field: FieldMetadata; value: unknown }) {
  const t = useTranslations('recordPage.fields');
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  const update = useRecordUpdate(object, recordId);
  const editable = isEditable(field);
  const target = relationTarget(field);
  const display = target ? <RelationValue target={target} id={value} /> : renderValue(field, value, fmt);

  const commit = (v: unknown) => {
    setEditing(false);
    if (JSON.stringify(v) === JSON.stringify(value ?? null)) return;
    update.mutate({ [field.apiName]: v }, { onError: (e) => notify.error(e, t('saveFailed')) });
  };

  return (
    <div className="contents" data-field={field.apiName}>
      <dt className="py-1 text-fg-muted">{field.label}</dt>
      <dd className="min-w-0 break-words py-1">
        {editing ? (
          <FieldEditor field={field} value={value} onCommit={commit} onCancel={() => setEditing(false)} labels={{ first: t('firstName'), last: t('lastName'), empty: t('empty') }} />
        ) : editable && target ? (
          // A link inside the edit button would nest interactive elements, so relations get a separate pencil.
          <span className={cn('flex w-full min-w-0 items-center gap-1 px-1', update.isPending && 'opacity-60')}>
            <span className="min-w-0 flex-1">{display}</span>
            <button type="button" aria-label={t('edit', { field: field.label })} onClick={() => setEditing(true)} className="shrink-0 rounded p-0.5 text-fg-subtle hover:bg-surface-active hover:text-fg">
              <Pencil size={12} aria-hidden />
            </button>
          </span>
        ) : editable ? (
          <button
            type="button"
            aria-label={t('edit', { field: field.label })}
            onClick={() => setEditing(true)}
            className={cn('group flex w-full min-w-0 items-center gap-1 rounded px-1 text-left hover:bg-surface-active', update.isPending && 'opacity-60')}
          >
            <span className="min-w-0 flex-1">{display}</span>
            <Pencil size={12} aria-hidden className="shrink-0 text-fg-subtle opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
          </button>
        ) : (
          <span className="px-1">{display}</span>
        )}
      </dd>
    </div>
  );
}

/** FIELDS widget: all (or `config.fields`) fields of the record, hiding system plumbing. */
export function FieldsWidget({ object, objectMeta, record, recordId, widget }: WidgetProps) {
  const t = useTranslations('recordPage.fields');
  const only = Array.isArray(widget.config.fields) ? (widget.config.fields as string[]) : null;
  const fields = objectMeta.fields.filter((f) => (only ? only.includes(f.apiName) : !f.isSystem || f.apiName === 'createdAt'));
  return (
    <dl className="grid grid-cols-[minmax(7rem,1fr)_2fr] gap-x-4 text-base" aria-label={t('title')}>
      {fields.map((f) => (
        <FieldRow key={f.id} object={object} recordId={recordId} field={f} value={record[f.apiName]} />
      ))}
    </dl>
  );
}

/** FIELD widget: a single field, chosen by `config.fieldApiName`. */
export function FieldWidget({ object, objectMeta, record, recordId, widget }: WidgetProps) {
  const t = useTranslations('recordPage.fields');
  const field = objectMeta.fields.find((f) => f.apiName === widget.config.fieldApiName);
  if (!field) return <p className="text-sm text-fg-muted">{t('chooseField')}</p>;
  return (
    <dl className="grid grid-cols-[minmax(7rem,1fr)_2fr] gap-x-4 text-base">
      <FieldRow object={object} recordId={recordId} field={field} value={record[field.apiName]} />
    </dl>
  );
}
