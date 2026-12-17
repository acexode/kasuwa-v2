'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Banner, Breadcrumb, Button, CalendarIcon, Card, CheckIcon, CurrencyIcon, EmptyState, Field, Input, ListIcon, SearchSmallIcon, Select, Skeleton, PlusIcon } from '@kasuwa/ui';
import { api, getAccessToken, getTenant } from '@/lib/api';
import type { Filter, ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useObjectMeta } from '@/features/objects/use-object';
import { FilterBar } from '@/features/views/filter-builder';
import { useFormat } from '@/lib/preferences';
import { PageHead } from '@/features/sales/page-head';
import type { ChartResult } from '@/features/views/data';
import { notify } from '@/shell/notify';
import { Chart } from './charts-lazy';
import { BreadcrumbSlot, PageActions, PageTitle } from '@/shell/page-chrome';
import { LoadError } from '@/shell/load-error';

type Group = { field: string; granularity?: string };
type Report = { id: string; name: string; type: 'TABULAR' | 'SUMMARY' | 'MATRIX'; objectId: string; columns: string[]; groupings: { rows: Group[]; columns: Group[] }; aggregates: { op: string; field?: string }[]; filter: Filter };
type Summary = { name?: string; labels: string[]; keys: string[]; count: number; values: (number | null)[]; level: number; children?: Summary[] };
type Result =
  | { type: 'TABULAR'; columns: string[]; rows: unknown[][] }
  | { type: 'SUMMARY'; aggregateLabels: string[]; groups: Summary[]; totals: (number | null)[]; totalCount: number }
  | { type: 'MATRIX'; aggregateLabels: string[]; rowHeaders: { key: string; label: string }[]; columnHeaders: { key: string; label: string }[]; cells: (number | null)[][][]; rowTotals: (number | null)[][]; columnTotals: (number | null)[][]; grandTotals: (number | null)[] };

const TH = 'px-3 py-2.5 text-xs font-medium tracking-[0.06em] text-slate uppercase';
const num = (fmt: ReturnType<typeof useFormat>, v: number | null) => (v === null ? '–' : fmt.number(v, { maximumFractionDigits: 2 }));

/** Renders a report result: flat table, nested summary with subtotals, or a pivot matrix with totals. */
export function ReportResultView({ result }: { result: Result }) {
  const t = useTranslations('reports');
  const fmt = useFormat();
  if (result.type === 'TABULAR') {
    return (
      <div className="overflow-auto"><table className="w-full text-sm"><caption className="sr-only">{t('results')}</caption>
        <thead><tr>{result.columns.map((c) => <th key={c} className={TH + " text-left"}>{c}</th>)}</tr></thead>
        <tbody>{result.rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((c, j) => <td key={j} className="p-1.5">{c === null ? '' : String(c)}</td>)}</tr>)}</tbody></table></div>
    );
  }
  if (result.type === 'SUMMARY') {
    const rows: { g: Summary; depth: number }[] = [];
    const walk = (gs: Summary[], depth: number) => gs.forEach((g) => { rows.push({ g, depth }); if (g.children) walk(g.children, depth + 1); });
    walk(result.groups, 0);
    return (
      <div className="overflow-auto"><table className="w-full text-sm"><caption className="sr-only">{t('results')}</caption>
        <thead><tr><th className={TH + " text-left"}>{t('group')}</th><th className={TH + " text-right"}>{t('count')}</th>{result.aggregateLabels.map((a) => <th key={a} className={TH + " text-right"}>{a}</th>)}</tr></thead>
        <tbody>
          {rows.map(({ g, depth }) => <tr key={g.keys.join('/')} className={`border-t border-border ${g.children ? 'bg-surface-sunken font-semibold' : ''}`}><td className="p-1.5" style={{ paddingLeft: 6 + depth * 18 }}>{g.labels[g.labels.length - 1]}</td><td className="p-1.5 text-right">{g.count}</td>{g.values.map((v, i) => <td key={i} className="p-1.5 text-right">{num(fmt, v)}</td>)}</tr>)}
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
      <PageTitle>{t('title')}</PageTitle>
      <PageActions><Link href={`/${tenant}/reports/new`}><Button size="sm" variant="primary" leftIcon={<PlusIcon size={14} />}>{t('newReport')}</Button></Link></PageActions>
      {list.isPending ? <Skeleton className="h-24 w-full" /> : !list.data?.length ? <EmptyState title={t('emptyList')} description={t('emptyListHint')} /> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.data.map((r) => <li key={r.id}><Card className="p-3"><Link href={`/${tenant}/reports/${r.id}`} className="font-medium hover:underline">{r.name}</Link><div className="text-sm text-fg-muted">{t(`type.${r.type}`)}</div></Card></li>)}</ul>
      )}
    </div>
  );
}

const AGG_OPS = ['count', 'sum', 'avg', 'min', 'max', 'countUnique'];
const GRANS = ['', 'day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear'];

export function ReportBuilderPage({ id, initialResult }: { id: string; initialResult?: { data: Result; meta: { totalRows: number; truncated: boolean } } }) {
  const t = useTranslations('reports');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const isNew = id === 'new';
  const existing = useQuery({ queryKey: qk(getTenant(), 'report', id), enabled: !isNew, queryFn: async () => (await api.get<ItemResponse<Report>>(`/reports/${id}`)).data });
  const objects = useQuery({ queryKey: qk(getTenant(), 'metadata', 'objects'), queryFn: () => api.get<ListResponse<{ id: string; apiName: string; labelPlural: string }>>('/metadata/objects'), select: (r) => r.data });
  const [draft, setDraft] = useState<Report | null>(null);
  const [result, setResult] = useState<{ data: Result; meta: { totalRows: number; truncated: boolean } } | null>(initialResult ?? null);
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

  const [find, setFind] = useState('');
  const [view, setView] = useState<'table' | 'bar' | 'line'>('table');

  if (!isNew && existing.isPending) return <div className="p-4"><Skeleton className="h-48 w-full" /></div>;
  if (existing.error) return <div className="p-4"><LoadError error={existing.error} onRetry={() => void existing.refetch()} /></div>;
  const gOpts = [{ value: NONE, label: t('none') }, ...fopts];
  const rowCount = report.type === 'MATRIX' || report.type === 'SUMMARY' ? 2 : 0;
  const labelOf = (api: string) => fields.find((f) => f.apiName === api)?.label ?? api;
  const isDate = (api: string) => ['DATE', 'DATE_TIME'].includes(fields.find((f) => f.apiName === api)?.type ?? '');
  const isNum = (api: string) => ['NUMBER', 'CURRENCY', 'NUMERIC', 'PERCENT'].includes(fields.find((f) => f.apiName === api)?.type ?? '');
  const roleOf = (api: string): 'rows' | 'columns' | 'values' | 'column' | null =>
    report.groupings.rows.some((g) => g.field === api) ? 'rows' : report.groupings.columns.some((g) => g.field === api) ? 'columns' : report.aggregates.some((x) => x.field === api) ? 'values' : report.columns.includes(api) ? 'column' : null;
  /** Ticking a field puts it where it usually belongs: dates across, numbers summed, everything else down the rows. */
  const toggle = (api: string) => {
    const role = roleOf(api);
    if (role === 'rows') return set({ groupings: { ...report.groupings, rows: report.groupings.rows.filter((g) => g.field !== api) } });
    if (role === 'columns') return set({ groupings: { ...report.groupings, columns: [] } });
    if (role === 'values') return set({ aggregates: report.aggregates.filter((x) => x.field !== api) });
    if (role === 'column') return set({ columns: report.columns.filter((c) => c !== api) });
    if (report.type === 'TABULAR') return set({ columns: [...report.columns, api] });
    if (isNum(api)) return set({ aggregates: [...report.aggregates, { op: 'sum', field: api }] });
    if (isDate(api)) return set({ type: 'MATRIX', groupings: { ...report.groupings, columns: [{ field: api, granularity: 'month' }] } });
    if (report.groupings.rows.length < 2) set({ groupings: { ...report.groupings, rows: [...report.groupings.rows, { field: api }] } });
  };
  const roleLabel = { rows: t('role.rows'), columns: t('role.columns'), values: t('role.values'), column: t('role.column') } as const;
  const chart = result ? resultToChart(result.data) : null;
  const unsaved = !!draft || isNew;

  const settingsForm = (
    <div className="flex flex-col gap-3">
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
            <Field label={t('aggregate')}>{(fid) => <Select id={fid} value={report.aggregates[0]?.op ?? 'count'} options={AGG_OPS.map((o) => ({ value: o, label: o }))} onValueChange={(op) => set({ aggregates: [{ ...report.aggregates[0], op }, ...report.aggregates.slice(1)] })} />}</Field>
            {report.aggregates[0] && report.aggregates[0].op !== 'count' && <Field label={t('aggregateField')}>{(fid) => <Select id={fid} value={report.aggregates[0]!.field ?? NONE} options={gOpts} onValueChange={(v) => set({ aggregates: [{ ...report.aggregates[0]!, field: v === NONE ? undefined : v }, ...report.aggregates.slice(1)] })} />}</Field>}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-auto bg-surface">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title'), href: `/${tenant}/reports` }, { label: report.name || t('newReport') }]} /></BreadcrumbSlot>
      <PageHead
        eyebrow={t('eyebrow')}
        title={report.name || t('newReport')}
        summary={`${t(`type.${report.type}`)} · ${objects.data?.find((o) => o.id === report.objectId)?.labelPlural ?? t('choose')}${unsaved ? ` · ${t('unsavedChanges')}` : ''}`}
        actions={
          <>
            {!isNew && !draft && (['csv', 'xlsx', 'pdf'] as const).map((f) => <Button key={f} variant="ghost" className="h-10" onClick={() => void download(f)}>{t('exportAs', { format: f.toUpperCase() })}</Button>)}
            <Button variant="secondary" className="h-10" disabled={!report.name.trim() || !report.objectId || run.isPending} onClick={() => run.mutate()}>{t('run')}</Button>
            <Button variant="primary" className="h-10" disabled={!report.name.trim() || !report.objectId || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
          </>
        }
      />
      <div className="flex flex-wrap items-end gap-3 px-6 pb-3.5 max-sm:px-4">
        <Field label={t('name')} className="w-64">{(fid) => <Input id={fid} value={report.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
        <Field label={t('object')} className="w-56">{(fid) => <Select id={fid} value={report.objectId || undefined} placeholder={t('choose')} onValueChange={(v) => set({ objectId: v, columns: [], groupings: { rows: [], columns: [] }, filter: {} })} options={(objects.data ?? []).map((o) => ({ value: o.id, label: o.labelPlural }))} />}</Field>
        <Field label={t('typeLabel')} className="w-44">{(fid) => <Select id={fid} value={report.type} onValueChange={(v) => set({ type: v as Report['type'], groupings: v === 'TABULAR' ? { rows: [], columns: [] } : report.groupings })} options={(['TABULAR', 'SUMMARY', 'MATRIX'] as const).map((x) => ({ value: x, label: t(`type.${x}`) }))} />}</Field>
      </div>
      {meta.data && <div className="px-6 pb-3 max-sm:px-4"><FilterBar fields={fields} value={report.filter} onChange={(f) => set({ filter: f })} /></div>}
      <div className="flex min-h-0 flex-1 border-t border-ring">
        <aside className="w-[276px] shrink-0 overflow-y-auto border-r border-ring bg-surface px-3.5 py-4" aria-label={t('objects')}>
          <span className="text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{t('objects')}</span>
          {meta.data && (
            <>
              <div className="mt-2 flex flex-col gap-0.5 rounded-[8px] px-2.5 py-2 shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><span className="text-[14px] font-semibold">{meta.data.labelPlural}</span></div>
              <label className="mt-2 flex h-8 items-center gap-2 rounded-[8px] px-2.5 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><SearchSmallIcon size={13} /><input aria-label={t('findField')} value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('findField')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" /></label>
              <span className="mt-3 block px-2 text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{meta.data.labelSingular}</span>
              <ul className="mt-1 flex flex-col">
                {fields.filter((f) => f.isActive && !f.isSystem && !['RICH_TEXT', 'RAW_JSON'].includes(f.type) && f.label.toLowerCase().includes(find.toLowerCase())).map((f) => {
                  const role = roleOf(f.apiName);
                  const Ico = isDate(f.apiName) ? CalendarIcon : isNum(f.apiName) ? CurrencyIcon : ListIcon;
                  return (
                    <li key={f.apiName}>
                      <button type="button" role="checkbox" aria-checked={!!role} onClick={() => toggle(f.apiName)} className={`flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-[13px] ${role ? 'bg-divider' : 'hover:bg-surface-sunken'}`}>
                        <span className={`flex size-[14px] flex-none items-center justify-center rounded-[3px] ${role ? 'bg-jade text-fg-on-primary' : 'shadow-[inset_0_0_0_1.5px_var(--k-text-disabled)]'}`}>{role && <CheckIcon size={9} strokeWidth={3} />}</span>
                        <Ico size={13} strokeWidth={1.8} className="text-slate-strong" />
                        <span className="flex-1 truncate text-left">{f.label}</span>
                        {role && <span className="text-[11px] text-slate">{roleLabel[role]}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </aside>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 border-b border-divider px-6 py-3">
            {report.type !== 'TABULAR' && <Chip2 label={t('role.rows')} value={report.groupings.rows.map((g) => labelOf(g.field)).join(' › ') || t('none')} />}
            {report.type === 'MATRIX' && <Chip2 label={t('role.columns')} value={report.groupings.columns[0] ? `${labelOf(report.groupings.columns[0].field)}${report.groupings.columns[0].granularity ? ` ${report.groupings.columns[0].granularity}` : ''}` : t('none')} />}
            {report.type !== 'TABULAR' ? <Chip2 label={t('role.values')} value={report.aggregates.map((x) => (x.field ? `${x.op} ${t('of')} ${labelOf(x.field)}` : x.op)).join(' · ') || 'count'} /> : <Chip2 label={t('columns')} value={report.columns.map(labelOf).join(', ') || t('none')} />}
            <span className="flex-1" />
            {chart && <div role="tablist" className="flex w-[220px] gap-0.5 rounded-[9px] bg-seg-track p-0.5">{(['table', 'bar', 'line'] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={`h-7 flex-1 rounded-[7px] text-[13px] ${view === k ? 'bg-surface font-semibold text-ink' : 'font-medium text-slate-strong'}`}>{t(`view.${k}`)}</button>)}</div>}
          </div>
          {meta.data && (
            <details className="border-b border-divider px-6 py-2 text-[13px]">
              <summary className="cursor-pointer text-slate-strong">{t('settings')}</summary>
              <div className="py-3">{settingsForm}</div>
            </details>
          )}
          <div className="p-6">
            {!result && <p className="text-[13px] text-slate">{t('runHint')}</p>}
            {result && (
              <section aria-label={t('results')}>
                {result.meta.truncated && <Banner tone="warning" title={t('truncated')}>{t('truncatedHint')}</Banner>}
                <p className="mb-2 text-[13px] text-slate">{t('rowsScanned', { count: result.meta.totalRows })}</p>
                {chart && view !== 'table' ? <div className="h-80 rounded-[12px] p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]"><Chart kind={view === 'bar' ? 'BAR' : 'LINE'} res={chart} /></div> : <ReportResultView result={result.data} />}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Chip2({ label, value }: { label: string; value: string }) {
  return <span className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] px-2.5 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><span className="text-slate">{label}</span><strong className="font-semibold">{value}</strong></span>;
}

/** A report result as chart points: top-level groups, with one series per matrix column. */
export function resultToChart(r: Result): ChartResult | null {
  const meta = { object: '', valueType: 'NUMBER' as const, totalRows: 0, truncated: false };
  if (r.type === 'SUMMARY') return { points: r.groups.map((g) => ({ key: g.keys.join('/'), label: g.labels[g.labels.length - 1] ?? '', value: g.values[0] ?? null })), seriesKeys: [], meta };
  if (r.type === 'MATRIX') {
    const series = r.columnHeaders.map((c) => c.label);
    return { points: r.rowHeaders.map((h, i) => ({ key: h.key, label: h.label, value: null, series: Object.fromEntries(r.columnHeaders.map((c, j) => [c.label, r.cells[i]?.[j]?.[0] ?? null])) })), seriesKeys: series, meta };
  }
  return null;
}
