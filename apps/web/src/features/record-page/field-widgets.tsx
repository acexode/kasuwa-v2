'use client';

import { useTranslations } from 'next-intl';
import type { WidgetProps } from '@/features/layouts/types';
import { Facts, parseSectionConfig } from './facts';
import { FieldLine, RelationSections } from './record-fields';

/** FIELDS widget: the record's fields card (or `config.fields`), plus related records when showing everything. */
export function FieldsWidget({ object, objectMeta, record, recordId, widget, editing }: WidgetProps) {
  const only = Array.isArray(widget.config.fields) ? (widget.config.fields as string[]) : null;
  return (
    <div className="flex flex-col gap-3">
      <Facts object={object} objectMeta={objectMeta} recordId={recordId} record={record} only={only} sections={parseSectionConfig(widget.config.sections)} readOnly={!!record.deletedAt} />
      {!only && !editing && <RelationSections object={object} recordId={recordId} />}
    </div>
  );
}

/** FIELD widget: a single field, chosen by `config.fieldApiName`. */
export function FieldWidget({ object, objectMeta, record, recordId, widget }: WidgetProps) {
  const t = useTranslations('recordPage.fields');
  const field = objectMeta.fields.find((f) => f.apiName === widget.config.fieldApiName);
  if (!field) return <p className="text-sm text-fg-muted">{t('chooseField')}</p>;
  return (
    <dl className="grid grid-cols-[minmax(7rem,1fr)_2fr] gap-x-4 text-base">
      <FieldLine object={object} recordId={recordId} field={field} value={record[field.apiName]} />
    </dl>
  );
}
