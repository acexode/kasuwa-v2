'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Tooltip, ChevronDownIcon, ChevronUpIcon, LockIcon } from '@kasuwa/ui';
import { ActorChip, type ActorLike } from '@/features/fields/chips';
import { isFieldEditable } from '@/features/fields/codec';
import { InlineField } from '@/features/fields/inline-field';
import { detailFields } from '@/features/fields/targets';
import type { FieldMetadata, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useMultiProgramme } from './record-fields';
import { useRecordUpdate } from './use-record-update';

export type SectionKey = 'about' | 'contact' | 'commercial';
export type FactSection = { id: string; title: string | null; fields: FieldMetadata[] };
/** Admin-set sections for a FIELDS widget: `config.sections`. Order is the admin's order. */
export type SectionConfig = { title: string; fields: string[] }[];

const CONTACT_TYPES = new Set(['PHONES', 'EMAILS', 'ADDRESS', 'LINKS']);
const MONEY_NAME = /amount|price|value|total|credit|terms|revenue|cost|discount|balance|budget/i;

/** Where a field lands when the admin has not arranged sections. */
export function sectionKeyOf(f: Pick<FieldMetadata, 'type' | 'apiName'>): SectionKey {
  if (CONTACT_TYPES.has(f.type)) return 'contact';
  if (f.type === 'CURRENCY' || ((f.type === 'NUMBER' || f.type === 'NUMERIC') && MONEY_NAME.test(f.apiName))) return 'commercial';
  return 'about';
}

export function parseSectionConfig(v: unknown): SectionConfig | null {
  if (!Array.isArray(v)) return null;
  const out = v.filter((s): s is { title: string; fields: string[] } => !!s && typeof (s as { title?: unknown }).title === 'string' && Array.isArray((s as { fields?: unknown }).fields));
  return out.length ? out : null;
}

/** Pure: split fields into named sections (admin config wins, else by field type); empty sections are dropped. */
export function groupFacts(fields: FieldMetadata[], titles: Record<SectionKey, string>, config?: SectionConfig | null): FactSection[] {
  if (config) {
    const byName = new Map(fields.map((f) => [f.apiName, f]));
    return config
      .map((s, i) => ({ id: `cfg-${i}`, title: s.title, fields: s.fields.map((n) => byName.get(n)).filter((f): f is FieldMetadata => !!f) }))
      .filter((s) => s.fields.length > 0);
  }
  const keys: SectionKey[] = ['about', 'contact', 'commercial'];
  return keys
    .map((k) => ({ id: k, title: titles[k], fields: fields.filter((f) => sectionKeyOf(f) === k) }))
    .filter((s) => s.fields.length > 0);
}

/** Why a field cannot be edited, or null when it can. */
export function readOnlyReason(f: Pick<FieldMetadata, 'type' | 'isSystem' | 'apiName'>): 'system' | 'calculated' | null {
  if (isFieldEditable(f)) return null;
  return f.type === 'FORMULA' ? 'calculated' : 'system';
}

export const rowCls = 'flex min-w-0 flex-col gap-0.5 in-data-[density=compact]:flex-row in-data-[density=compact]:items-baseline in-data-[density=compact]:gap-3 in-data-[density=compact]:py-[3px]';
export const labelCls = 'flex shrink-0 items-center gap-1 text-[12px] text-slate in-data-[density=compact]:w-28';

export function FactRow({ object, recordId, field, value, readOnly }: { object: string; recordId: string; field: FieldMetadata; value: unknown; readOnly?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const tf = useTranslations('fields');
  const update = useRecordUpdate(object, recordId);
  const reason = readOnlyReason(field);
  return (
    <div data-field={field.apiName} className={`group/fact ${rowCls}`}>
      <dt className={labelCls}>
        <span className="truncate">{field.label}</span>
        {reason && (
          <Tooltip content={t(reason === 'calculated' ? 'readOnlyCalculated' : 'readOnlySystem')}>
            <button type="button" aria-label={t('readOnlyLabel', { field: field.label })} className="inline-flex text-fg-subtle opacity-0 focus-visible:opacity-100 group-hover/fact:opacity-100">
              <LockIcon size={11} aria-hidden />
            </button>
          </Tooltip>
        )}
      </dt>
      <dd className="min-h-[17px] min-w-0 flex-1 break-words text-[14px] leading-[normal] text-ink">
        <InlineField
          field={field}
          value={value}
          readOnly={readOnly}
          pending={update.isPending}
          emptyLabel={t('add', { field: field.label.toLowerCase() })}
          onSave={(v) => update.mutate({ [field.apiName]: v }, { onError: (e) => notify.error(e, tf('saveFailed')) })}
        />
      </dd>
    </div>
  );
}

export function Section({ title, children, defaultOpen = true, action }: { title: string | null; children: ReactNode; defaultOpen?: boolean; action?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <section className="flex flex-col border-b border-divider last:border-b-0">
      {title && (
        <div className="flex h-10 items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-slate">
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="h-full flex-1 text-left uppercase tracking-[0.06em]">{title}</button>
          {action}
          <button type="button" aria-hidden tabIndex={-1} onClick={() => setOpen((o) => !o)} className="grid h-full place-items-center"><Chevron size={14} strokeWidth={2} aria-hidden /></button>
        </div>
      )}
      {open && <dl className="m-0 flex flex-col gap-3 pb-4">{children}</dl>}
    </section>
  );
}

const asActor = (v: unknown): ActorLike | null => (v && typeof v === 'object' ? (v as ActorLike) : null);

/** "Created by Musa Bello via import · 3 Nov": who and where from, then when. */
export function SystemRows({ record, defaultOpen = true }: { record: RecordRow; defaultOpen?: boolean }) {
  const t = useTranslations('recordPage.ws');
  const ts = useTranslations('fields');
  const fmt = useFormat();
  const created = asActor(record.createdBy);
  const updated = asActor(record.updatedBy);
  const via = (a: ActorLike) => (a.source && a.source !== 'MANUAL' ? t('via', { source: ts(`source.${a.source}`) }) : null);
  const row = (key: string, label: string, a: ActorLike | null, at: unknown, style: 'date' | 'relative') => {
    if (!a && !at) return null;
    const iso = typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
    const when = iso ? (style === 'date' ? fmt.date(iso, 'medium') : fmt.relative(iso)) : null;
    return (
      <div key={key} className={rowCls}>
        <dt className={labelCls}>{label}</dt>
        <dd className="flex min-h-[17px] min-w-0 flex-wrap items-center gap-x-1.5 text-[14px] leading-[normal] text-ink">
          {a ? <ActorChip actor={a} sourceLabel={(s) => ts(`source.${s}`)} /> : null}
          {a && via(a) ? <span className="text-slate">{via(a)}</span> : null}
          {when && <span className="text-slate">{a ? '· ' : ''}<time dateTime={iso ?? undefined} title={iso ? fmt.dateTime(iso) : undefined}>{when}</time></span>}
        </dd>
      </div>
    );
  };
  const rows = [row('c', t('created'), created, record.createdAt, 'date'), row('u', t('updated'), updated, record.updatedAt, 'relative')].filter(Boolean);
  if (!rows.length) return null;
  return <Section title={t('sections.system')} defaultOpen={defaultOpen}>{rows}</Section>;
}

export type FactsProps = {
  object: string;
  objectMeta: ObjectMetadata & { fields: FieldMetadata[] };
  recordId: string;
  record: RecordRow;
  /** Explicit field list (layout widget config) renders one untitled section. */
  only?: string[] | null;
  sections?: SectionConfig | null;
  showSystem?: boolean;
  /** Deleted records are read-only. */
  readOnly?: boolean;
  /** Side panel: first fields in two columns, rest behind "Show all N fields". */
  compact?: boolean;
};

/** The facts column: named, collapsible sections of label-above-value rows, then humanised system rows. */
export function Facts({ object, objectMeta, recordId, record, only, sections, showSystem = true, readOnly, compact }: FactsProps) {
  const t = useTranslations('recordPage.ws');
  const multi = useMultiProgramme();
  const fields = only
    ? only.map((n) => objectMeta.fields.find((f) => f.apiName === n)).filter((f): f is FieldMetadata => !!f)
    : detailFields(objectMeta.fields, { multiProgramme: multi, labelField: objectMeta.labelIdentifierField });
  const groups: FactSection[] = only
    ? [{ id: 'only', title: null, fields }]
    : groupFacts(fields, { about: t('sections.about'), contact: t('sections.contact'), commercial: t('sections.commercial') }, sections);
  const [expanded, setExpanded] = useState(false);
  const flat = groups.flatMap((g) => g.fields);
  if (compact && !only && flat.length > 6) {
    const head = flat.slice(0, 6);
    return (
      <div role="group" aria-label={t('factsLabel')} className="flex min-w-0 flex-col gap-3">
        {expanded ? (
          <>
            {groups.map((g) => (
              <Section key={g.id} title={g.title}>
                {g.fields.map((f) => <FactRow key={f.id} object={object} recordId={recordId} field={f} value={record[f.apiName]} readOnly={readOnly} />)}
              </Section>
            ))}
            {showSystem && <SystemRows record={record} />}
          </>
        ) : (
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3">
            {head.map((f) => <FactRow key={f.id} object={object} recordId={recordId} field={f} value={record[f.apiName]} readOnly={readOnly} />)}
          </dl>
        )}
        {(
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)} className="self-start rounded-chip text-[14px] font-semibold text-jade-text hover:underline">
            {expanded ? t('showFewerFields') : t('showAllFields', { count: flat.length })}
          </button>
        )}
      </div>
    );
  }
  return (
    <div role="group" aria-label={t('factsLabel')} className="flex min-w-0 flex-col">
      {groups.map((g) => (
        <Section key={g.id} title={g.title}>
          {g.fields.map((f) => <FactRow key={f.id} object={object} recordId={recordId} field={f} value={record[f.apiName]} readOnly={readOnly} />)}
        </Section>
      ))}
      {!only && showSystem && <SystemRows record={record} />}
    </div>
  );
}
