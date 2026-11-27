'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Banner, Breadcrumb, Button, Card, EmptyState, Field, Input, Select, Skeleton } from '@kasuwa/ui';
import { api, getAccessToken, getTenant } from '@/lib/api';
import type { Filter, ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useObjectMeta } from '@/features/objects/use-object';
import { FilterBar } from '@/features/views/filter-builder';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';

type Group = { field: string; granularity?: string };
type Report = { id: string; name: string; type: 'TABULAR' | 'SUMMARY' | 'MATRIX'; objectId: string; columns: string[]; groupings: { rows: Group[]; columns: Group[] }; aggregates: { op: string; field?: string }[]; filter: Filter };
type Summary = { name?: string; labels: string[]; keys: string[]; count: number; values: (number | null)[]; level: number; children?: Summary[] };
type Result =
  | { type: 'TABULAR'; columns: string[]; rows: unknown[][] }
  | { type: 'SUMMARY'; aggregateLabels: string[]; groups: Summary[]; totals: (number | null)[]; totalCount: number }
  | { type: 'MATRIX'; aggregateLabels: string[]; rowHeaders: { key: string; label: string }[]; columnHeaders: { key: string; label: string }[]; cells: (number | null)[][][]; rowTotals: (number | null)[][]; columnTotals: (number | null)[][]; grandTotals: (number | null)[] };

const num = (fmt: ReturnType<typeof useFormat>, v: number | null) => (v === null ? '–' : fmt.number(v, { maximumFractionDigits: 2 }));

/** Renders a report result: flat table, nested summary with subtotals, or a pivot matrix with totals. */
export function ReportResultView({ result }: { result: Result }) {
  const t = useTranslations('reports');
  const fmt = useFormat();
  if (result.type === 'TABULAR') {
    return (
      <div className="overflow-auto"><table className="w-full text-sm"><caption className="sr-only">{t('results')}</caption>
        <thead><tr>{result.columns.map((c) => <th key={c} className="p-1.5 text-left font-medium">{c}</th>)}</tr></thead>
        <tbody>{result.rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((c, j) => <td key={j} className="p-1.5">{c === null ? '' : String(c)}</td>)}</tr>)}</tbody></table></div>
    );
  }
  if (result.type === 'SUMMARY') {
    const rows: { g: Summary; depth: number }[] = [];
    const walk = (gs: Summary[], depth: number) => gs.forEach((g) => { rows.push({ g, depth }); if (g.children) walk(g.children, depth + 1); });
    walk(result.groups, 0);
    return (
      <div className="overflow-auto"><table className="w-full text-sm"><caption className="sr-only">{t('results')}</caption>
        <thead><tr><th className="p-1.5 text-left">{t('group')}</th><th className="p-1.5 text-right">{t('count')}</th>{result.aggregateLabels.map((a) => <th key={a} className="p-1.5 text-right">{a}</th>)}</tr></thead>
        <tbody>
          {rows.map(({ g, depth }) => <tr key={g.keys.join('/')} className={`border-t border-border ${g.children ? 'bg-surface-muted font-medium' : ''}`}><td className="p-1.5" style={{ paddingLeft: 6 + depth * 18 }}>{g.labels[g.labels.length - 1]}</td><td className="p-1.5 text-right">{g.count}</td>{g.values.map((v, i) => <td key={i} className="p-1.5 text-right">{num(fmt, v)}</td>)}</tr>)}
          <tr className="border-t-2 border-border font-semibold"><td className="p-1.5">{t('total')}</td><td className="p-1.5 text-right">{result.totalCount}</td>{result.totals.map((v, i) => <td key={i} className="p-1.5 text-right">{num(fmt, v)}</td>)}</tr>
        </tbody></table></div>
    );
  }
  const multi = result.aggregateLabels.length > 1;
  return (
    <div className="overflow-auto"><table className="w-full text-sm" data-testid="pivot"><caption className="sr-only">{t('results')}</caption>
      <thead>
        <tr><th rowSpan={multi ? 2 : 1} className="p-1.5 text-left" /> {result.columnHeaders.map((c) => <th key={c.key} colSpan={result.aggregateLabels.length} className="p-1.5 text-right">{c.label}</th>)}<th colSpan={result.aggregateLabels.length} className="p-1.5 text-right">{t('total')}</th></tr>
        {multi && <tr>{[...result.columnHeaders, { key: 't', label: '' }].flatMap((c) => result.aggregateLabels.map((a) => <th key={`${c.key}${a}`} className="p-1 text-right text-xs font-normal text-fg-muted">{a}</th>))}</tr>}
      </thead>
      <tbody>
        {result.rowHeaders.map((r, i) => <tr key={r.key} className="border-t border-border"><th scope="row" className="p-1.5 text-left font-medium">{r.label}</th>{result.cells[i]!.flatMap((cell, j) => cell.map((v, k) => <td key={`${j}-${k}`} className="p-1.5 text-right">{num(fmt, v)}</td>))}{result.rowTotals[i]!.map((v, k) => <td key={`t${k}`} className="p-1.5 text-right font-medium">{num(fmt, v)}</td>)}</tr>)}
        <tr className="border-t-2 border-border font-semibold"><th scope="row" className="p-1.5 text-left">{t('total')}</th>{result.columnTotals.flatMap((c, j) => c.map((v, k) => <td key={`${j}-${k}`} className="p-1.5 text-right">{num(fmt, v)}</td>))}{result.grandTotals.map((v, k) => <td key={k} className="p-1.5 text-right">{num(fmt, v)}</td>)}</tr>
      </tbody></table></div>
  );
}

export function ReportsListPage() {
  const t = useTranslations('reports');
  const { tenant } = useParams<{ tenant: string }>();
  const list = useQuery({ queryKey: qk(getTenant(), 'reports'), queryFn: async () => (await api.get<ListResponse<Report>>('/reports')).data });
  return (
    <div className="p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <PageActions><Link href={`/${tenant}/reports/new`}><Button size="sm" variant="primary" leftIcon={<Plus size={14} />}>{t('newReport')}</Button></Link></PageActions>
      {list.isPending ? <Skeleton className="h-24 w-full" /> : !list.data?.length ? <EmptyState title={t('emptyList')} description={t('emptyListHint')} /> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.data.map((r) => <li key={r.id}><Card className="p-3"><Link href={`/${tenant}/reports/${r.id}`} className="font-medium hover:underline">{r.name}</Link><div className="text-sm text-fg-muted">{t(`type.${r.type}`)}</div></Card></li>)}</ul>
      )}
    </div>
  );
}

const AGG_OPS = ['count', 'sum', 'avg', 'min', 'max', 'countUnique'];
const GRANS = ['', 'day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear'];

export function ReportBuilderPage({ id }: { id: string }) {
  const t = useTranslations('reports');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const isNew = id === 'new';
  const existing = useQuery({ queryKey: qk(getTenant(), 'report', id), enabled: !isNew, queryFn: async () => (await api.get<ItemResponse<Report>>(`/reports/${id}`)).data });
  const objects = useQuery({ queryKey: qk(getTenant(), 'metadata', 'objects'), queryFn: () => api.get<ListResponse<{ id: string; apiName: string; labelPlural: string }>>('/metadata/objects'), select: (r) => r.data });
  const [draft, setDraft] = useState<Report | null>(null);
  const [result, setResult] = useState<{ data: Result; meta: { totalRows: number; truncated: boolean } } | null>(null);
  const report: Report = draft ?? existing.data ?? { id: '', name: '', type: 'SUMMARY', objectId: '', columns: [], groupings: { rows: [], columns: [] }, aggregates: [{ op: 'count' }], filter: {} };
  const objApi = objects.data?.find((o) => o.id === report.objectId)?.apiName ?? '';
  const meta = useObjectMeta(objApi);
  const fields = meta.data?.fields ?? [];
  const fopts = fields.filter((f) => f.isActive && !['RICH_TEXT', 'RAW_JSON'].includes(f.type)).map((f) => ({ value: f.apiName, label: f.label }));
  const set = (p: Partial<Report>) => setDraft({ ...report, ...p });
  const grp = (side: 'rows' | 'columns', i: number, p: Partial<Group>) => set({ groupings: { ...report.groupings, [side]: report.groupings[side].map((g, j) => (j === i ? { ...g, ...p } : g)) } });
  const NONE = '__none__';

  const save = useMutation({
    mutationFn: async () => {
      const body = { name: report.name, type: report.type, objectId: report.objectId, columns: report.columns, groupings: report.groupings, aggregates: report.aggregates, filter: report.filter };
      return (await (isNew ? api.post<ItemResponse<Report>>('/reports', body) : api.patch<ItemResponse<Report>>(`/reports/${id}`, body))).data;
    },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'reports') }); notify.success(t('saved')); if (isNew) router.replace(`/${tenant}/reports/${r.id}`); setDraft(null); },
    onError: (e) => notify.error(e),
  });
  const run = useMutation({
    mutationFn: async () => {
      const rid = isNew || draft ? (await save.mutateAsync()).id : id;
      return await api.post<{ data: Result; meta: { totalRows: number; truncated: boolean } }>(`/reports/${rid}/run`);
    },
    onSuccess: setResult,
    onError: (e) => notify.error(e),
  });
  const download = async (format: 'csv' | 'xlsx' | 'pdf') => {
    const res = await fetch(`/api/v1/reports/${id}/export?format=${format}`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
    if (!res.ok) return notify.error(new Error(res.statusText));
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = `${report.name || 'report'}.${format}`; a.click(); URL.revokeObjectURL(url);
  };

  if (!isNew && existing.isPending) return <div className="p-4"><Skeleton className="h-48 w-full" /></div>;
  if (existing.error) return <div className="p-4"><Banner tone="danger" title={t('loadError')}>{existing.error.message}</Banner></div>;
  const gOpts = [{ value: NONE, label: t('none') }, ...fopts];
  const rowCount = report.type === 'MATRIX' || report.type === 'SUMMARY' ? 2 : 0;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 overflow-auto p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title'), href: `/${tenant}/reports` }, { label: report.name || t('newReport') }]} /></BreadcrumbSlot>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('name')}>{(fid) => <Input id={fid} value={report.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
        <Field label={t('typeLabel')}>{(fid) => <Select id={fid} value={report.type} onValueChange={(v) => set({ type: v as Report['type'], groupings: v === 'TABULAR' ? { rows: [], columns: [] } : report.groupings })} options={(['TABULAR', 'SUMMARY', 'MATRIX'] as const).map((x) => ({ value: x, label: t(`type.${x}`) }))} />}</Field>
        <Field label={t('object')}>{(fid) => <Select id={fid} value={report.objectId || undefined} placeholder={t('choose')} onValueChange={(v) => set({ objectId: v, columns: [], groupings: { rows: [], columns: [] }, filter: {} })} options={(objects.data ?? []).map((o) => ({ value: o.id, label: o.labelPlural }))} />}</Field>
      </div>
      {meta.data && (
        <>
          <FilterBar fields={fields} value={report.filter} onChange={(f) => set({ filter: f })} />
          {report.type === 'TABULAR' ? (
            <Field label={t('columns')} hint={t('columnsHint')}>{(fid) => <Input id={fid} value={report.columns.join(', ')} onChange={(e) => set({ columns: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />}</Field>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {Array.from({ length: Math.min(rowCount, report.groupings.rows.length + 1) }, (_, i) => (
                <div key={`r${i}`} className="flex gap-2">
                  <Field label={t('rowGroup', { n: i + 1 })}>{(fid) => <Select id={fid} value={report.groupings.rows[i]?.field ?? NONE} options={gOpts} onValueChange={(v) => v === NONE ? set({ groupings: { ...report.groupings, rows: report.groupings.rows.filter((_, j) => j !== i) } }) : report.groupings.rows[i] ? grp('rows', i, { field: v }) : set({ groupings: { ...report.groupings, rows: [...report.groupings.rows, { field: v }] } })} />}</Field>
                  {report.groupings.rows[i] && <Field label={t('granularity')}>{(fid) => <Select id={fid} value={report.groupings.rows[i]!.granularity ?? NONE} options={GRANS.map((g) => ({ value: g || NONE, label: g || t('none') }))} onValueChange={(v) => grp('rows', i, { granularity: v === NONE ? undefined : v })} />}</Field>}
                </div>
              ))}
              {report.type === 'MATRIX' && (
                <div className="flex gap-2">
                  <Field label={t('columnGroup')}>{(fid) => <Select id={fid} value={report.groupings.columns[0]?.field ?? NONE} options={gOpts} onValueChange={(v) => set({ groupings: { ...report.groupings, columns: v === NONE ? [] : [{ field: v, granularity: report.groupings.columns[0]?.granularity }] } })} />}</Field>
                  {report.groupings.columns[0] && <Field label={t('granularity')}>{(fid) => <Select id={fid} value={report.groupings.columns[0]!.granularity ?? NONE} options={GRANS.map((g) => ({ value: g || NONE, label: g || t('none') }))} onValueChange={(v) => grp('columns', 0, { granularity: v === NONE ? undefined : v })} />}</Field>}
                </div>
              )}
              <div className="flex gap-2 sm:col-span-2">
                <Field label={t('aggregate')}>{(fid) => <Select id={fid} value={report.aggregates[0]?.op ?? 'count'} options={AGG_OPS.map((o) => ({ value: o, label: o }))} onValueChange={(op) => set({ aggregates: [{ ...report.aggregates[0], op }] })} />}</Field>
                {report.aggregates[0] && report.aggregates[0].op !== 'count' && <Field label={t('aggregateField')}>{(fid) => <Select id={fid} value={report.aggregates[0]!.field ?? NONE} options={gOpts} onValueChange={(v) => set({ aggregates: [{ ...report.aggregates[0]!, field: v === NONE ? undefined : v }] })} />}</Field>}
              </div>
            </div>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!report.name.trim() || !report.objectId || run.isPending} onClick={() => run.mutate()}>{t('run')}</Button>
        <Button variant="secondary" disabled={!report.name.trim() || !report.objectId || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
        {!isNew && !draft && (['csv', 'xlsx', 'pdf'] as const).map((f) => <Button key={f} variant="ghost" onClick={() => void download(f)}>{t('exportAs', { format: f.toUpperCase() })}</Button>)}
      </div>
      {result && (
        <section aria-label={t('results')}>
          {result.meta.truncated && <Banner tone="warning" title={t('truncated')}>{t('truncatedHint')}</Banner>}
          <p className="mb-2 text-sm text-fg-muted">{t('rowsScanned', { count: result.meta.totalRows })}</p>
          <ReportResultView result={result.data} />
        </section>
      )}
    </div>
  );
}
