'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Breadcrumb, Button, Card, Dialog, EmptyState, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageActions, PageTitle } from '@/shell/page-chrome';
import { usePrompt } from '@/shell/confirm';

type Model = { id: string; name: string; status: 'PLANNING' | 'ACTIVE' | 'ARCHIVED' };
type Territory = { id: string; name: string; parentId: string | null; modelId: string; criteria: Record<string, unknown> | null };
type Count = { territoryId: string; object: string; count: number };
type Stats = { accounts: number; assignedAccounts: number; unassignedAccounts: number; added: number; removed: number };
const FIELDS = ['address.country', 'address.state', 'address.city', 'employees'] as const;

const tone = { PLANNING: 'gray', ACTIVE: 'green', ARCHIVED: 'amber' } as const;

/** Rows in tree order with their depth. */
function flatten(items: Territory[]): { t: Territory; depth: number }[] {
  const kids = new Map<string | null, Territory[]>();
  for (const i of items) kids.set(i.parentId, [...(kids.get(i.parentId) ?? []), i]);
  const out: { t: Territory; depth: number }[] = [];
  const walk = (p: string | null, depth: number) => { for (const k of kids.get(p) ?? []) { out.push({ t: k, depth }); if (depth < 20) walk(k.id, depth + 1); } };
  walk(null, 0);
  return out;
}

const ruleText = (c: Record<string, unknown> | null): string => {
  if (!c || !Object.keys(c).length) return '';
  const bits: string[] = [];
  const add = (f: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(f)) {
      if (k === 'and' && Array.isArray(v)) v.forEach((x) => add(x as Record<string, unknown>));
      else if (v && typeof v === 'object') for (const [op, val] of Object.entries(v as Record<string, unknown>)) bits.push(`${k} ${op} ${Array.isArray(val) ? val.join(', ') : String(val)}`);
    }
  };
  add(c);
  return bits.join(' · ');
};

export function TerritoriesPage() {
  const t = useTranslations('territories');
  const prompt = usePrompt();
  const qc = useQueryClient();
  const [modelId, setModelId] = useState<string>('');
  const [addOpen, setAddOpen] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const inval = () => qc.invalidateQueries({ queryKey: qk(getTenant(), 'territories') });

  const models = useQuery({ queryKey: qk(getTenant(), 'territories', 'models'), queryFn: async () => (await api.get<ListResponse<Model>>('/records/territoryModel', { query: { limit: 100 } })).data });
  const selected = models.data?.find((m) => m.id === modelId) ?? models.data?.find((m) => m.status === 'ACTIVE') ?? models.data?.[0];
  const terrs = useQuery({
    queryKey: qk(getTenant(), 'territories', 'list', selected?.id), enabled: !!selected,
    queryFn: async () => (await api.post<ListResponse<Territory>>('/records/territory/query', { filter: { modelId: { eq: selected!.id } }, limit: 500 })).data,
  });
  const counts = useQuery({ queryKey: qk(getTenant(), 'territories', 'counts', selected?.id), enabled: !!selected, queryFn: async () => (await api.get<ItemResponse<Count[]>>(`/territories/summary/${selected!.id}`)).data });

  const createModel = useMutation({
    mutationFn: async (name: string) => (await api.post<ItemResponse<Model>>('/records/territoryModel', { name })).data,
    onSuccess: (m) => { setModelId(m.id); void inval(); },
    onError: (e) => notify.error(e),
  });
  const activate = useMutation({
    mutationFn: async (id: string) => (await api.post<ItemResponse<{ stats: Stats }>>(`/territory-models/${id}/activate`)).data,
    onSuccess: (d) => { setStats(d.stats); void inval(); notify.success(t('activated')); },
    onError: (e) => notify.error(e),
  });
  const reassign = useMutation({
    mutationFn: async (v: { id: string; dryRun: boolean }) => (await api.post<ItemResponse<Stats>>(`/territory-models/${v.id}/reassign`, undefined, { query: v.dryRun ? { dryRun: 'true' } : undefined })).data,
    onSuccess: (d, v) => { setStats(d); if (!v.dryRun) void inval(); },
    onError: (e) => notify.error(e),
  });
  const clone = useMutation({
    mutationFn: async (id: string) => (await api.post<ItemResponse<{ id: string }>>(`/territory-models/${id}/clone`, { name: `${selected?.name ?? ''} ${t('copySuffix')}` })).data,
    onSuccess: (d) => { setModelId(d.id); void inval(); },
    onError: (e) => notify.error(e),
  });

  const accountsIn = (tid: string) => counts.data?.find((c) => c.territoryId === tid && c.object === 'company')?.count ?? 0;
  const rows = flatten(terrs.data ?? []);

  return (
    <div className="p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <PageTitle>{t('title')}</PageTitle>
      <PageActions>
        <Button size="sm" variant="secondary" onClick={async () => { const n = await prompt({ title: t('newModel'), label: t('newModelPrompt'), confirmLabel: t('newModel') }); if (n) createModel.mutate(n); }}>{t('newModel')}</Button>
        {selected && <Button size="sm" variant="primary" onClick={() => setAddOpen(true)}>{t('addTerritory')}</Button>}
      </PageActions>
      {models.isPending ? <Skeleton className="h-24 w-full" /> : !selected ? (
        <EmptyState title={t('empty')} description={t('emptyHint')} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="w-64"><Select aria-label={t('model')} value={selected.id} onValueChange={setModelId} options={(models.data ?? []).map((m) => ({ value: m.id, label: `${m.name} (${t(`status.${m.status}`)})` }))} /></div>
            <Tag color={tone[selected.status]}>{t(`status.${selected.status}`)}</Tag>
            {selected.status !== 'ACTIVE' && selected.status !== 'ARCHIVED' && <Button size="sm" variant="primary" disabled={activate.isPending} onClick={() => activate.mutate(selected.id)}>{t('activate')}</Button>}
            <Button size="sm" variant="secondary" disabled={reassign.isPending} onClick={() => reassign.mutate({ id: selected.id, dryRun: true })}>{t('preview')}</Button>
            {selected.status === 'ACTIVE' && <Button size="sm" variant="secondary" disabled={reassign.isPending} onClick={() => reassign.mutate({ id: selected.id, dryRun: false })}>{t('rerun')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => clone.mutate(selected.id)}>{t('clone')}</Button>
          </div>
          {stats && (
            <Card className="mb-3 p-3 text-sm" role="status">
              {t('stats', { accounts: stats.accounts, assigned: stats.assignedAccounts, unassigned: stats.unassignedAccounts, added: stats.added, removed: stats.removed })}
            </Card>
          )}
          {terrs.isPending ? <Skeleton className="h-32 w-full" /> : rows.length === 0 ? <EmptyState title={t('noTerritories')} description={t('noTerritoriesHint')} /> : (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border text-left text-fg-muted"><th className="p-2 font-medium">{t('territory')}</th><th className="p-2 font-medium">{t('rules')}</th><th className="p-2 text-right font-medium">{t('accounts')}</th></tr></thead>
              <tbody>{rows.map(({ t: r, depth }) => (
                <tr key={r.id} className="border-b border-border">
                  <td className="p-2 font-medium" style={{ paddingInlineStart: `${0.5 + depth * 1.25}rem` }}>{r.name}</td>
                  <td className="p-2 text-fg-muted">{ruleText(r.criteria) || t('noRules')}</td>
                  <td className="p-2 text-right tabular-nums">{accountsIn(r.id)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {addOpen && <AddDialog modelId={selected.id} parents={terrs.data ?? []} onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); void inval(); }} />}
        </>
      )}
    </div>
  );
}

function AddDialog({ modelId, parents, onClose, onSaved }: { modelId: string; parents: Territory[]; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('territories');
  const NONE = '__none__';
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState(NONE);
  const [field, setField] = useState<string>(FIELDS[1]);
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const num = field === 'employees';
      const criteria = value.trim() ? { [field]: num ? { gte: Number(value) } : { in: value.split(',').map((v) => v.trim()).filter(Boolean) } } : {};
      return api.post('/records/territory', { name: name.trim(), modelId, parentId: parentId === NONE ? null : parentId, criteria });
    },
    onSuccess: onSaved,
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('addTerritory')} closeLabel={t('close')} footer={<Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>{t('create')}</Button>}>
      <div className="flex flex-col gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('parent')}>{(id) => <Select id={id} value={parentId} onValueChange={setParentId} options={[{ value: NONE, label: t('noParent') }, ...parents.map((p) => ({ value: p.id, label: p.name }))]} />}</Field>
        <Field label={t('ruleField')}>{(id) => <Select id={id} value={field} onValueChange={setField} options={FIELDS.map((f) => ({ value: f, label: t(`fields.${f.replace('.', '_')}`) }))} />}</Field>
        <Field label={t('ruleValue')} hint={field === 'employees' ? t('ruleHintNumber') : t('ruleHintList')}>{(id) => <Input id={id} value={value} onChange={(e) => setValue(e.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}
