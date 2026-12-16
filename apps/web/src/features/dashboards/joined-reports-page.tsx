'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Breadcrumb, Button, Card, EmptyState, Field, Input, Select, Skeleton, PlusIcon, TrashIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageTitle } from '@/shell/page-chrome';

type Join = { alias: string; object: string; left: string; right: string; kind: 'INNER' | 'LEFT' };
type Def = { primary: { object: string }; joins: Join[]; type: 'TABULAR' | 'SUMMARY'; columns: string[]; groupings: { rows: { field: string }[]; columns: [] }; aggregates: { op: string; field?: string }[] };
type Saved = { id: string; name: string; definition: Def };
type Result = { result: { type: string; columns?: string[]; rows?: unknown[][]; aggregateLabels?: string[]; groups?: { labels: string[]; values: (number | null)[]; count: number }[]; totals?: (number | null)[] }; totalRows: number; truncated: boolean };

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export function JoinedReportsPage() {
  const t = useTranslations('joinedReports');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'joined-reports');
  const saved = useQuery({ queryKey: key, queryFn: async () => (await api.get<ListResponse<Saved>>('/joined-reports')).data });
  const [name, setName] = useState('');
  const [primary, setPrimary] = useState('company');
  const [joins, setJoins] = useState<Join[]>([{ alias: 'opps', object: 'opportunity', left: 'id', right: 'companyId', kind: 'LEFT' }]);
  const [type, setType] = useState<'TABULAR' | 'SUMMARY'>('SUMMARY');
  const [columns, setColumns] = useState('name');
  const [groupBy, setGroupBy] = useState('name');
  const [aggField, setAggField] = useState('opps.amount.amountMinor');
  const [aggOp, setAggOp] = useState('sum');

  const def = (): Def => ({
    primary: { object: primary.trim() },
    joins,
    type,
    columns: type === 'TABULAR' ? list(columns) : [],
    groupings: { rows: type === 'SUMMARY' && groupBy.trim() ? [{ field: groupBy.trim() }] : [], columns: [] },
    aggregates: type === 'SUMMARY' ? [{ op: aggOp, ...(aggOp === 'count' ? {} : { field: aggField.trim() }) }] : [],
  });
  const preview = useMutation({ mutationFn: async () => (await api.post<ItemResponse<Result>>('/joined-reports/preview', def())).data, onError: (e) => notify.error(e) });
  const save = useMutation({
    mutationFn: () => api.post('/joined-reports', { name: name.trim(), definition: def() }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); setName(''); notify.success(t('saved')); },
    onError: (e) => notify.error(e),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/joined-reports/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  const setJoin = (i: number, patch: Partial<Join>) => setJoins((js) => js.map((j, k) => (k === i ? { ...j, ...patch } : j)));
  const r = preview.data?.result;

  return (
    <div className="p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <PageTitle>{t('title')}</PageTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="flex flex-col gap-3 p-3 lg:col-span-2">
          <Field label={t('primary')} hint={t('objectHint')}>{(id) => <Input id={id} value={primary} onChange={(e) => setPrimary(e.target.value)} />}</Field>
          {joins.map((j, i) => (
            <fieldset key={i} className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-5">
              <legend className="px-1 text-xs text-fg-muted">{t('join', { n: i + 1 })}</legend>
              <Input aria-label={t('alias')} placeholder={t('alias')} value={j.alias} onChange={(e) => setJoin(i, { alias: e.target.value })} />
              <Input aria-label={t('joinObject')} placeholder={t('joinObject')} value={j.object} onChange={(e) => setJoin(i, { object: e.target.value })} />
              <Input aria-label={t('left')} placeholder={t('left')} value={j.left} onChange={(e) => setJoin(i, { left: e.target.value })} />
              <Input aria-label={t('right')} placeholder={t('right')} value={j.right} onChange={(e) => setJoin(i, { right: e.target.value })} />
              <div className="flex gap-1">
                <Select aria-label={t('kind')} value={j.kind} onValueChange={(v) => setJoin(i, { kind: v as Join['kind'] })} options={[{ value: 'LEFT', label: t('left_') }, { value: 'INNER', label: t('inner') }]} />
                <Button size="sm" variant="ghost" aria-label={t('removeJoin')} onClick={() => setJoins((js) => js.filter((_, k) => k !== i))}><TrashIcon size={14} /></Button>
              </div>
            </fieldset>
          ))}
          {joins.length < 3 && <div><Button size="sm" variant="secondary" leftIcon={<PlusIcon size={14} />} onClick={() => setJoins((js) => [...js, { alias: `j${js.length + 1}`, object: '', left: 'id', right: 'id', kind: 'LEFT' }])}>{t('addJoin')}</Button></div>}
          <Field label={t('type')}>{(id) => <Select id={id} value={type} onValueChange={(v) => setType(v as 'TABULAR' | 'SUMMARY')} options={[{ value: 'SUMMARY', label: t('summary') }, { value: 'TABULAR', label: t('tabular') }]} />}</Field>
          {type === 'TABULAR' ? (
            <Field label={t('columns')} hint={t('columnsHint')}>{(id) => <Input id={id} value={columns} onChange={(e) => setColumns(e.target.value)} />}</Field>
          ) : (
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label={t('groupBy')}>{(id) => <Input id={id} value={groupBy} onChange={(e) => setGroupBy(e.target.value)} />}</Field>
              <Field label={t('aggregate')}>{(id) => <Select id={id} value={aggOp} onValueChange={setAggOp} options={['count', 'sum', 'avg', 'min', 'max'].map((o) => ({ value: o, label: o }))} />}</Field>
              {aggOp !== 'count' && <Field label={t('aggregateField')}>{(id) => <Input id={id} value={aggField} onChange={(e) => setAggField(e.target.value)} />}</Field>}
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Button variant="primary" disabled={preview.isPending} onClick={() => preview.mutate()}>{t('run')}</Button>
            <Input className="w-56" aria-label={t('name')} placeholder={t('name')} value={name} onChange={(e) => setName(e.target.value)} />
            <Button variant="secondary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
          </div>
          {preview.isPending && <Skeleton className="h-24 w-full" />}
          {r && (
            <div className="overflow-auto">
              {preview.data!.truncated && <p className="mb-1 text-sm text-warning">{t('truncated')}</p>}
              {r.type === 'TABULAR' ? (
                <table className="w-full text-sm"><thead><tr>{r.columns?.map((c) => <th key={c} className="p-1 text-left font-medium">{c}</th>)}</tr></thead>
                  <tbody>{r.rows?.slice(0, 200).map((row, i) => <tr key={i} className="border-t border-border">{row.map((c, k) => <td key={k} className="p-1">{String(c ?? '')}</td>)}</tr>)}</tbody></table>
              ) : (
                <table className="w-full text-sm"><thead><tr><th className="p-1 text-left font-medium">{t('group')}</th><th className="p-1 text-right font-medium">{t('count')}</th>{r.aggregateLabels?.map((a) => <th key={a} className="p-1 text-right font-medium">{a}</th>)}</tr></thead>
                  <tbody>{r.groups?.map((g, i) => <tr key={i} className="border-t border-border"><td className="p-1">{g.labels.join(' / ')}</td><td className="p-1 text-right tabular-nums">{g.count}</td>{g.values.map((v, k) => <td key={k} className="p-1 text-right tabular-nums">{v ?? '–'}</td>)}</tr>)}</tbody></table>
              )}
            </div>
          )}
        </Card>
        <aside>
          <h2 className="mb-2 text-sm font-medium">{t('savedReports')}</h2>
          {saved.isPending ? <Skeleton className="h-16 w-full" /> : !saved.data?.length ? <EmptyState title={t('none')} /> : (
            <ul className="flex flex-col gap-2">{saved.data.map((s) => (
              <li key={s.id}><Card className="flex items-center justify-between gap-2 p-2">
                <button type="button" className="truncate text-left hover:underline" onClick={() => { setPrimary(s.definition.primary.object); setJoins(s.definition.joins); setType(s.definition.type); setColumns(s.definition.columns.join(', ')); setGroupBy(s.definition.groupings.rows[0]?.field ?? ''); setAggOp(s.definition.aggregates[0]?.op ?? 'sum'); setAggField(s.definition.aggregates[0]?.field ?? ''); }}>{s.name}</button>
                <Button size="sm" variant="ghost" aria-label={t('delete', { name: s.name })} onClick={() => remove.mutate(s.id)}><TrashIcon size={14} /></Button>
              </Card></li>
            ))}</ul>
          )}
        </aside>
      </div>
    </div>
  );
}
