'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Combobox, type ComboOption } from '@kasuwa/ui';
import { useObjectMeta, useRecord } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, Filter, ListResponse, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { recordLabel } from './record-label';

/** Target object api name of a RELATION field, or null when it points at something without a record page (members). */
export function relationTarget(field: Pick<FieldMetadata, 'type' | 'relation'>): string | null {
  if (field.type !== 'RELATION') return null;
  const t = (field.relation as { targetObject?: string } | null | undefined)?.targetObject;
  return t && t !== 'tenantMember' ? t : null;
}

/** Text paths of the label field, so the picker can search it server side. */
export function labelSearchPaths(meta: Pick<ObjectMetadata, 'labelIdentifierField' | 'fields'> | null | undefined): string[] {
  const key = meta?.labelIdentifierField;
  if (!key) return [];
  const f = meta?.fields?.find((x) => x.apiName === key);
  return f?.type === 'FULL_NAME' ? [`${key}.firstName`, `${key}.lastName`] : [key];
}

export function searchFilterFor(paths: string[], q: string): Filter | undefined {
  const text = q.trim();
  if (!text || !paths.length) return undefined;
  return { or: paths.map((p) => ({ [p]: { contains: text } })) } as Filter;
}

/** Read-only display: the target record's label, linking to its page. */
export function RelationValue({ target, id }: { target: string; id: unknown }) {
  const { tenant } = useParams<{ tenant: string }>();
  const meta = useObjectMeta(target);
  const rec = useRecord(target, typeof id === 'string' ? id : '');
  if (typeof id !== 'string' || !id) return <span className="text-fg-subtle">–</span>;
  const label = rec.data ? recordLabel(meta.data, rec.data, id.slice(0, 8)) : id.slice(0, 8);
  return (
    <Link href={`/${tenant}/objects/${target}/${id}`} className="text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
      {label}
    </Link>
  );
}

type EditorProps = { field: FieldMetadata; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void };

/** Inline editor: a searchable picker over the target object's records. Picking commits; the clear option sets null. */
export function RelationEditor({ field, value, onCommit, onCancel }: EditorProps) {
  const t = useTranslations('recordPage.relation');
  const target = relationTarget(field) ?? '';
  const meta = useObjectMeta(target);
  const current = typeof value === 'string' && value ? value : null;
  const currentRec = useRecord(target, current ?? '');
  const [q, setQ] = useState('');
  const paths = labelSearchPaths(meta.data);

  const hits = useQuery({
    queryKey: qk(getTenant(), 'records', target, 'picker', q),
    enabled: !!meta.data,
    queryFn: async () => (await api.post<ListResponse<RecordRow>>(`/records/${target}/query`, { filter: searchFilterFor(paths, q), limit: 20 })).data,
  });

  const options = useMemo<ComboOption[]>(() => {
    const out = new Map<string, ComboOption>();
    if (current) out.set(current, { value: current, label: currentRec.data ? recordLabel(meta.data, currentRec.data, current.slice(0, 8)) : current.slice(0, 8) });
    for (const r of hits.data ?? []) out.set(r.id, { value: r.id, label: recordLabel(meta.data, r, r.id.slice(0, 8)) });
    return [...out.values()];
  }, [hits.data, current, currentRec.data, meta.data]);

  return (
    <div className="flex items-center gap-1" onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <Combobox
        aria-label={field.label}
        value={current}
        options={options}
        placeholder={t('search', { object: meta.data?.labelSingular ?? '' })}
        emptyText={t('none')}
        filter={false}
        onSearch={setQ}
        onValueChange={(v) => onCommit(v)}
      />
      {current && (
        <button type="button" className="shrink-0 text-xs text-fg-muted underline" onClick={() => onCommit(null)}>
          {t('clear')}
        </button>
      )}
    </div>
  );
}
