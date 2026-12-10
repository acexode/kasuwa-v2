'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { IconButton, Skeleton, ChevronDownIcon, ChevronRightIcon, CloseIcon, getIcon } from '@kasuwa/ui';
import { RelChip } from '@/features/activities/linked-chips';
import { fieldIcon } from '@/features/fields/field-icons';
import { InlineField } from '@/features/fields/inline-field';
import { RefPicker } from '@/features/fields/pickers';
import { detailFields } from '@/features/fields/targets';
import { flattenPages, usePatchRecord, useRecordList } from '@/features/views/data';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse, ListResponse, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useRecordUpdate } from './use-record-update';

/** True when the workspace has more than one programme, the only case where programmeId is worth showing. */
export function useMultiProgramme(): boolean {
  const q = useQuery({
    queryKey: qk(getTenant(), 'programmes'),
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<ItemResponse<{ id: string; name: string }[]>>('/programmes')).data,
  });
  return (q.data?.length ?? 0) > 1;
}

/** One icon + label + inline-editable value. */
export function FieldLine({ object, recordId, field, value }: { object: string; recordId: string; field: FieldMetadata; value: unknown }) {
  const t = useTranslations('fields');
  const update = useRecordUpdate(object, recordId);
  const Icon = fieldIcon(field.type);
  return (
    <div className="contents" data-field={field.apiName}>
      <dt className="flex items-center gap-1.5 py-1 text-fg-muted">
        <Icon size={14} aria-hidden className="shrink-0" />
        <span className="truncate">{field.label}</span>
      </dt>
      <dd className="min-w-0 break-words py-0.5">
        <InlineField
          field={field}
          value={value}
          pending={update.isPending}
          onSave={(v) => update.mutate({ [field.apiName]: v }, { onError: (e) => notify.error(e, t('saveFailed')) })}
        />
      </dd>
    </div>
  );
}

export type FieldsCardProps = {
  object: string;
  objectMeta: ObjectMetadata & { fields: FieldMetadata[] };
  recordId: string;
  record: RecordRow;
  /** Explicit field api names (layout widget config); otherwise every field worth showing. */
  only?: string[] | null;
};

/** The "fields" card: system plumbing hidden, empty fields shown as an editable placeholder. */
export function RecordFieldsCard({ object, objectMeta, recordId, record, only }: FieldsCardProps) {
  const t = useTranslations('fields');
  const multi = useMultiProgramme();
  const fields = only
    ? only.map((n) => objectMeta.fields.find((f) => f.apiName === n)).filter((f): f is FieldMetadata => !!f)
    : detailFields(objectMeta.fields, { multiProgramme: multi, labelField: objectMeta.labelIdentifierField });
  return (
    <dl className="grid grid-cols-[minmax(7rem,1fr)_2fr] items-start gap-x-4 text-base" aria-label={t('title')}>
      {fields.map((f) => (
        <FieldLine key={f.id} object={object} recordId={recordId} field={f} value={record[f.apiName]} />
      ))}
    </dl>
  );
}

// ---- relation sections ----

type Inbound = { object: ObjectMetadata & { fields: FieldMetadata[] }; field: FieldMetadata };

/** Every other object that points at this one through a relation field. */
export function inboundRelations(all: (ObjectMetadata & { fields?: FieldMetadata[] })[], object: string): Inbound[] {
  const out: Inbound[] = [];
  for (const o of all) {
    if (!o.isActive) continue;
    for (const f of o.fields ?? []) {
      const target = (f.relation as { targetObject?: string } | null | undefined)?.targetObject;
      if (f.isActive && f.type === 'RELATION' && target === object) out.push({ object: o as Inbound['object'], field: f });
    }
  }
  return out;
}

function useAllObjects() {
  return useQuery({
    queryKey: qk(getTenant(), 'metadata', 'objects', 'all'),
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<ListResponse<ObjectMetadata & { fields?: FieldMetadata[] }>>('/metadata/objects')).data,
  });
}

function RelationSection({ inbound, recordId }: { inbound: Inbound; recordId: string }) {
  const t = useTranslations('fields');
  const child = inbound.object.apiName;
  const [openSet, setOpen] = useState<boolean | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useRecordList(child, { filter: { [inbound.field.apiName]: { eq: recordId } }, limit: 10 });
  const patch = usePatchRecord(child);
  const rows = flattenPages(list.data);
  const total = list.data?.pages[0]?.totalCount ?? rows.length;
  const set = (row: { id: string; updatedAt?: string }, v: string | null) =>
    patch.mutate({ id: row.id, patch: { [inbound.field.apiName]: v }, updatedAt: row.updatedAt }, { onSuccess: () => void list.refetch(), onError: (e) => notify.error(e) });
  // Empty relations start folded so the populated ones read like the designed side card.
  const open = openSet ?? (list.isPending || total > 0);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  const Icon = getIcon(inbound.object.icon ?? undefined);
  return (
    <section aria-label={inbound.object.labelPlural} className="flex flex-col border-b border-divider py-3.5 last:border-b-0 md:gap-1 md:border-b-0 md:border-t md:py-3 md:first:border-t-0 md:first:pt-0">
      <div className="flex items-center gap-1.5 pb-2 md:gap-2 md:pb-0">
        <button type="button" aria-expanded={open} className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-ink md:gap-2 md:text-[14px]" onClick={() => setOpen(!open)}>
          <Chevron size={14} aria-hidden className="text-slate md:hidden" />
          <Icon size={16} strokeWidth={1.9} aria-hidden className="hidden text-slate-strong md:block" />
          {inbound.object.labelPlural}
        </button>
        <span className="tabular-nums text-slate md:text-[14px] md:font-medium">{total}</span>
        <button type="button" className="ml-auto text-[12.5px] font-semibold text-jade-link hover:underline md:text-[13px] md:font-normal" onClick={() => setAdding((a) => !a)} aria-label={t('addRelated', { object: inbound.object.labelSingular })}>
          + {t('add')}
        </button>
      </div>
      {adding && (
        <RefPicker
          target={{ kind: 'record', object: child }}
          label={t('addRelated', { object: inbound.object.labelSingular })}
          value={null}
          onCancel={() => setAdding(false)}
          onChange={(id) => {
            setAdding(false);
            if (id) patch.mutate({ id, patch: { [inbound.field.apiName]: recordId } }, { onSuccess: () => void list.refetch(), onError: (e) => notify.error(e) });
          }}
        />
      )}
      {open && (list.isPending ? <Skeleton className="h-6 w-1/2" /> : rows.length === 0 ? (
        <p className="m-0 text-[13px] text-fg-subtle">{t('noRelated')}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((r) => (
            <li key={r.id} className="group/rel flex min-w-0 items-center gap-2 py-[5px]">
              <RelChip object={child} id={r.id} size="md" />
              <IconButton size="sm" variant="ghost" className="ml-auto opacity-0 focus-visible:opacity-100 group-hover/rel:opacity-100" label={t('detach', { object: inbound.object.labelSingular })} icon={<CloseIcon size={12} />} onClick={() => set(r, null)} />
            </li>
          ))}
          {total > rows.length && <li className="text-xs text-slate">{t('more', { count: total - rows.length })}</li>}
        </ul>
      ))}
    </section>
  );
}

/** Related records grouped by the object that links to this record, each with "add" and "detach". */
export function RelationSections({ object, recordId, hide }: { object: string; recordId: string; /** Related objects another card already shows. */ hide?: string[] }) {
  const all = useAllObjects();
  const inbound = inboundRelations(all.data ?? [], object).filter((i) => !hide?.includes(i.object.apiName));
  if (!inbound.length) return null;
  return (
    <div className="flex flex-col" data-testid="relation-sections">
      {inbound.map((i) => <RelationSection key={`${i.object.apiName}.${i.field.apiName}`} inbound={i} recordId={recordId} />)}
    </div>
  );
}
