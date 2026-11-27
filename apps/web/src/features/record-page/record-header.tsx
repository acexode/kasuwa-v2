'use client';

import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Avatar, getIcon } from '@kasuwa/ui';
import { ActorChip } from '@/features/fields/chips';
import { isFieldEditable, sameValue } from '@/features/fields/codec';
import { FieldInput } from '@/features/fields/field-input';
import { labelOf } from '@/features/fields/titles';
import type { FieldMetadata, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useRecordUpdate } from './use-record-update';

const PERSON_OBJECTS = new Set(['person', 'contact', 'lead', 'user']);

export type RecordHeaderProps = {
  object: string;
  objectMeta: ObjectMetadata & { fields: FieldMetadata[] };
  recordId: string;
  record: RecordRow;
  /** `page` uses an h1 and a larger avatar; `panel` an h2. */
  variant?: 'page' | 'panel';
  /** Buttons shown at the right of the title row (favourite, actions...). */
  actions?: ReactNode;
};

/** Avatar or object icon, the record's title (click to edit), and "created by / at". */
export function RecordHeader({ object, objectMeta, recordId, record, variant = 'page', actions }: RecordHeaderProps) {
  const t = useTranslations('fields');
  const fmt = useFormat();
  const update = useRecordUpdate(object, recordId);
  const [editing, setEditing] = useState(false);
  const labelField = objectMeta.fields.find((f) => f.apiName === objectMeta.labelIdentifierField);
  const label = labelOf(objectMeta, record, recordId.slice(0, 8));
  const Icon = getIcon(objectMeta.icon ?? undefined);
  const canEdit = !!labelField && isFieldEditable(labelField);
  const Heading = variant === 'page' ? 'h1' : 'h2';
  const created = record.createdAt ? String(record.createdAt) : null;
  const creator = record.createdBy && typeof record.createdBy === 'object' ? (record.createdBy as { source?: string; name?: string; id?: string | null }) : null;

  const save = (v: unknown) => {
    setEditing(false);
    if (labelField && !sameValue(v, record[labelField.apiName])) update.mutate({ [labelField.apiName]: v }, { onError: (e) => notify.error(e, t('saveFailed')) });
  };

  return (
    <header className="flex items-start gap-3">
      {PERSON_OBJECTS.has(object) || !objectMeta.icon
        ? <Avatar name={label} size="lg" />
        : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-jade-tint text-jade-text"><Icon size={20} aria-hidden /></span>}
      <div className="min-w-0 flex-1">
        {editing && labelField ? (
          <FieldInput field={labelField} value={record[labelField.apiName]} onCommit={save} onCancel={() => setEditing(false)} />
        ) : (
          <div className="group flex items-center gap-1">
            <Heading className={variant === 'page' ? 'truncate text-2xl font-semibold tracking-tight text-ink' : 'truncate text-lg font-semibold text-ink'}>{label}</Heading>
            {canEdit && (
              <button type="button" aria-label={t('edit', { field: labelField!.label })} onClick={() => setEditing(true)} className="shrink-0 rounded p-1 text-fg-subtle opacity-0 hover:bg-surface-active hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
                <Pencil size={12} aria-hidden />
              </button>
            )}
          </div>
        )}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate">
          <span className="text-xs font-medium uppercase tracking-widest">{objectMeta.labelSingular}</span>
          {creator && <span className="inline-flex items-center gap-1">{t('createdBy')} <ActorChip actor={creator} sourceLabel={(s) => t(`source.${s}`)} /></span>}
          {created && <time dateTime={created} title={fmt.dateTime(created)}>{t('createdAt', { when: fmt.relative(created) })}</time>}
        </p>
      </div>
      {actions}
    </header>
  );
}
