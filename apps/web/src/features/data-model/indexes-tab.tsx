'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Banner, Button, Card, IconButton, MultiSelect, Skeleton, Switch } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useConfirm } from '@/shell/confirm';
import { errText, type AdminField, type AdminObject } from './admin-model';

export type ObjectIndex = {
  name: string; managed: boolean; id: string | null; fields: string[]; unique: boolean;
  status: 'building' | 'ready' | 'failed' | 'system'; error: string | null; definition: string | null; createdAt: string | null;
};

/** Field types the server will index (mirrors the API; the server stays the authority). */
export const INDEXABLE = new Set(['TEXT', 'NUMBER', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'RATING', 'UUID', 'RELATION', 'DURATION']);
export const MAX_FIELDS = 4;

export const indexableFields = (fields: AdminField[]): AdminField[] => fields.filter((f) => f.isActive && INDEXABLE.has(f.type));

/** Pure: whether the picked fields can be submitted. */
export const canCreate = (picked: string[]): boolean => picked.length >= 1 && picked.length <= MAX_FIELDS;

/** Custom indexes of one object: list, build (unique or not) and delete. Platform indexes are shown read-only. */
export function IndexesTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel.indexes');
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = qk(getTenant(), 'metadata', 'indexes', object.id);
  const list = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: ObjectIndex[] }>(`/metadata/objects/${object.id}/indexes`)).data });
  const [picked, setPicked] = useState<string[]>([]);
  const [unique, setUnique] = useState(false);
  const options = indexableFields(object.fields).map((f) => ({ value: f.id, label: f.label }));
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const create = useMutation({
    mutationFn: () => api.post(`/metadata/objects/${object.id}/indexes`, { fieldIds: picked, unique }),
    onSuccess: async () => { setPicked([]); setUnique(false); await refresh(); },
    onError: () => void refresh(),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/metadata/indexes/${id}`), onSuccess: () => refresh() });

  const custom = (list.data ?? []).filter((i) => i.managed);
  const system = (list.data ?? []).filter((i) => !i.managed);
  const label = (apiName: string) => object.fields.find((f) => f.apiName === apiName)?.label ?? apiName;

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('new')}</h3>
        <p className="text-fg-muted">{t('hint')}</p>
        <MultiSelect aria-label={t('fields')} options={options} value={picked} onValueChange={(v) => setPicked(v.slice(0, MAX_FIELDS))} placeholder={t('pick', { max: MAX_FIELDS })} />
        <Switch checked={unique} onCheckedChange={setUnique} label={t('unique')} />
        {unique ? <Banner tone="info">{t('uniqueHint')}</Banner> : null}
        {create.error ? <Banner tone="danger">{errText(create.error)}</Banner> : null}
        <div><Button variant="primary" loading={create.isPending} disabled={!canCreate(picked)} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </Card>

      {list.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      <Card className="divide-y divide-border p-0">
        {custom.length === 0 && !list.isLoading ? <p className="p-4 text-fg-muted">{t('none')}</p> : null}
        {custom.map((i) => (
          <div key={i.id} className="flex items-center gap-3 px-4 py-2">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{i.fields.map(label).join(', ')}</div>
              {i.error ? <div className="text-sm text-danger">{i.error}</div> : null}
            </div>
            {i.unique ? <Badge tone="primary">{t('uniqueBadge')}</Badge> : null}
            <Badge tone={i.status === 'failed' ? 'danger' : 'neutral'}>{t(`status.${i.status}`)}</Badge>
            <IconButton variant="ghost" label={t('delete', { fields: i.fields.map(label).join(', ') })} icon={<Trash2 size={14} />}
              onClick={async () => { if (i.id && (await confirm({ title: t('deleteTitle'), danger: true }))) remove.mutate(i.id); }} />
          </div>
        ))}
      </Card>

      {system.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-fg-muted">{t('system', { count: system.length })}</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {system.map((i) => <li key={i.name}><code className="break-all text-fg-muted">{i.name}</code></li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
