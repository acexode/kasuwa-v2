'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Combobox, MultiSelect, type ComboOption } from '@kasuwa/ui';
import { useObjectMeta } from '@/features/objects/use-object';
import { api, getTenant } from '@/lib/api';
import type { Filter, ItemResponse, ListResponse, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { nameToLabelValue } from './codec';
import type { RefTarget } from './targets';
import { labelOf, titleKey, useTitle, useTitles } from './titles';

const CREATE_PREFIX = '__create__:';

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

type Hit = { id: string; label: string };

/** Search hits for any target kind. Records go through the records API, members through /members. */
function useHits(target: RefTarget, q: string) {
  const objectName = target.kind === 'record' ? target.object : '';
  const meta = useObjectMeta(objectName);
  const hits = useQuery({
    queryKey: qk(getTenant(), 'picker', target.kind, objectName, q),
    enabled: target.kind !== 'record' || !!meta.data,
    staleTime: 15_000,
    queryFn: async (): Promise<Hit[]> => {
      if (target.kind === 'member') {
        const r = await api.get<ItemResponse<{ id: string; name: string; email: string }[]>>('/members/directory', { query: { q, limit: 20 } });
        return r.data.map((m) => ({ id: m.id, label: m.name || m.email }));
      }
      if (target.kind === 'programme') {
        const r = await api.get<ItemResponse<{ id: string; name: string }[]>>('/programmes');
        const needle = q.trim().toLowerCase();
        return r.data.filter((p) => p.name.toLowerCase().includes(needle)).map((p) => ({ id: p.id, label: p.name }));
      }
      const r = await api.post<ListResponse<RecordRow>>(`/records/${target.object}/query`, { filter: searchFilterFor(labelSearchPaths(meta.data), q), limit: 20 });
      return r.data.map((row) => ({ id: row.id, label: labelOf(meta.data, row, row.id.slice(0, 8)) }));
    },
  });
  return { meta: meta.data, hits: hits.data ?? [] };
}

/** Creates a record from a typed name (label field only) and returns its id: Twenty's "Add new" in the picker. */
function useCreateFromName(object: string, meta: ObjectMetadata | null | undefined) {
  const qc = useQueryClient();
  const t = useTranslations('fields');
  return useMutation({
    mutationFn: async (name: string) => {
      const key = meta?.labelIdentifierField ?? 'name';
      const type = meta?.fields?.find((f) => f.apiName === key)?.type ?? 'TEXT';
      return (await api.post<ItemResponse<RecordRow>>(`/records/${object}`, { [key]: nameToLabelValue(type, name) })).data;
    },
    onSuccess: (rec) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object, 'list') });
      notify.success(t('created', { object: meta?.labelSingular ?? object }));
      qc.setQueryData(titleKey({ kind: 'record', object }, rec.id), { id: rec.id, label: labelOf(meta, rec, rec.id.slice(0, 8)), icon: meta?.icon ?? null });
    },
    onError: (e) => notify.error(e),
  });
}

type PickerProps = {
  target: RefTarget;
  label: string;
  value: string | null;
  onChange: (id: string | null) => void;
  onCancel?: () => void;
  /** Records only: offer "Create <typed text>" at the bottom of the list. */
  allowCreate?: boolean;
};

/** Search-and-pick one reference (record, member or programme). Picking commits; Clear sets null. */
export function RefPicker({ target, label, value, onChange, onCancel, allowCreate = true }: PickerProps) {
  const t = useTranslations('fields');
  const [q, setQ] = useState('');
  const { meta, hits } = useHits(target, q);
  const current = useTitle(target, value);
  const create = useCreateFromName(target.kind === 'record' ? target.object : '', meta);
  const typed = q.trim();

  const options = useMemo<ComboOption[]>(() => {
    const out = new Map<string, ComboOption>();
    if (value) out.set(value, { value, label: current.data?.label ?? value.slice(0, 8) });
    for (const h of hits) out.set(h.id, { value: h.id, label: h.label });
    const list = [...out.values()];
    if (allowCreate && target.kind === 'record' && typed && !list.some((o) => o.label.toLowerCase() === typed.toLowerCase())) {
      list.push({ value: CREATE_PREFIX + typed, label: t('createNamed', { name: typed }) });
    }
    return list;
  }, [hits, value, current.data, allowCreate, target.kind, typed, t]);

  const noun = target.kind === 'record' ? (meta?.labelSingular ?? '') : target.kind === 'member' ? t('member') : t('programme');
  return (
    <div className="flex items-center gap-1" onKeyDown={(e) => e.key === 'Escape' && onCancel?.()}>
      <Combobox
        aria-label={label}
        value={value}
        options={options}
        placeholder={t('search', { object: noun })}
        emptyText={t('noResults')}
        filter={false}
        onSearch={setQ}
        onValueChange={(v) => {
          if (v?.startsWith(CREATE_PREFIX)) create.mutate(v.slice(CREATE_PREFIX.length), { onSuccess: (rec) => onChange(rec.id) });
          else onChange(v);
        }}
      />
      {value && (
        <button type="button" className="shrink-0 text-xs text-fg-muted underline" onClick={() => onChange(null)}>
          {t('clear')}
        </button>
      )}
    </div>
  );
}

/** Multi-reference (ARRAY of ids): chips with remove, plus a search box to add. */
export function RefMultiPicker({ target, label, value, onChange }: { target: RefTarget; label: string; value: string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslations('fields');
  const [q, setQ] = useState('');
  const { hits } = useHits(target, q);
  const known = useTitles(target, value);
  const options = useMemo<ComboOption[]>(() => {
    const out = new Map<string, ComboOption>();
    for (const id of value) out.set(id, { value: id, label: known.get(id) ?? id.slice(0, 8) });
    for (const h of hits) out.set(h.id, { value: h.id, label: h.label });
    return [...out.values()];
  }, [hits, value, known]);
  return <MultiSelect aria-label={label} value={value} onValueChange={onChange} options={options} filter={false} onSearch={setQ} placeholder={t('search', { object: '' })} emptyText={t('noResults')} />;
}
