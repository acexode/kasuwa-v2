'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Settings2, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Banner, Breadcrumb, Button, Field, IconButton, Input, Select, Sheet, Skeleton, Spinner } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { Filter, ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useObjectMeta } from '@/features/objects/use-object';
import { FilterBar } from '@/features/views/filter-builder';
import type { ChartResult } from '@/features/views/data';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { AdvancedWidget, type AdvancedData } from './advanced-widgets';
import { Chart, type ChartKind } from './charts-lazy';
import { KpiValue } from './kpi-value';
import { moveBy, nextSlot, resizeBy, resolveCollisions, type Grid } from './grid-math';

export type Widget = { id: string; dashboardId: string; type: string; title: string | null; grid: Grid; config: Record<string, unknown> };
export type DashboardFilter = { id: string; label?: string; object: string; field: string; condition: Record<string, unknown> };
type Dashboard = { id: string; title: string; filters: DashboardFilter[]; widgets: Widget[] };
type TableData = { type: 'TABLE'; columns: string[]; rows: Record<string, unknown>[] };

const ROW_H = 72;
const WIDGET_TYPES = ['KPI', 'BAR', 'LINE', 'PIE', 'FUNNEL', 'GAUGE', 'HEATMAP', 'COHORT', 'TABLE', 'RICH_TEXT', 'IFRAME'] as const;
const OPS = ['count', 'sum', 'avg', 'min', 'max', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty'] as const;
const GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear'] as const;

function WidgetBody({ w, filters }: { w: Widget; filters: DashboardFilter[] }) {
  const t = useTranslations('dashboards');
  const q = useQuery({
    queryKey: qk(getTenant(), 'widget', w.id, w.config, w.type, filters),
    enabled: !['RICH_TEXT', 'IFRAME'].includes(w.type) && !!w.config.object,
    queryFn: async () => (await api.post<ItemResponse<ChartResult | TableData | AdvancedData>>(`/dashboard-widgets/${w.id}/data`, { filters })).data,
  });
  if (w.type === 'RICH_TEXT') return <p className="whitespace-pre-wrap p-1">{String(w.config.text ?? '')}</p>;
  if (w.type === 'IFRAME') return w.config.url ? <iframe title={w.title ?? t('embed')} src={String(w.config.url)} sandbox="allow-scripts allow-same-origin" className="size-full border-0" /> : null;
  if (!w.config.object) return <p className="text-fg-muted">{t('configure')}</p>;
  if (q.isPending) return <Skeleton className="size-full" />;
  if (q.error) return <p className="text-danger">{q.error.message}</p>;
  const d = q.data!;
  if ('type' in d && d.type === 'TABLE') {
    return (
      <table className="w-full text-sm"><thead><tr>{d.columns.map((c) => <th key={c} className="p-1 text-left font-medium">{c}</th>)}</tr></thead>
        <tbody>{d.rows.map((r, i) => <tr key={i} className="border-t border-border">{d.columns.map((c) => <td key={c} className="truncate p-1">{typeof r[c] === 'object' ? JSON.stringify(r[c]) : String(r[c] ?? '')}</td>)}</tr>)}</tbody></table>
    );
  }
  if ('kind' in d) return <AdvancedWidget d={d} />;
  const res = d as ChartResult;
  return w.type === 'KPI' ? <KpiValue res={res} /> : <Chart kind={w.type as ChartKind} res={res} />;
}

function ConfigPanel({ widget, onSave, onClose }: { widget: Widget; onSave: (patch: Partial<Widget>) => void; onClose: () => void }) {
  const t = useTranslations('dashboards');
  const [draft, setDraft] = useState<Widget>(widget);
  const cfg = draft.config as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- free-form per-widget-type config
  const objectMeta = useObjectMeta(String(cfg.object ?? ''));
  const fields = objectMeta.data?.fields ?? [];
  const set = (patch: Record<string, unknown>) => setDraft((d) => ({ ...d, config: { ...d.config, ...patch } }));
  const NONE = '__none__';
  const fopts = [{ value: NONE, label: t('none') }, ...fields.map((f) => ({ value: f.apiName, label: f.label }))];
  const isChart = ['KPI', 'BAR', 'LINE', 'PIE', 'FUNNEL', 'GAUGE'].includes(draft.type);
  const isHeat = draft.type === 'HEATMAP';
  const isCohort = draft.type === 'COHORT';
  const dateField = (api?: string) => ['DATE', 'DATE_TIME'].includes(fields.find((f) => f.apiName === api)?.type ?? '');
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('configureWidget')}>
      <div className="flex flex-col gap-3 overflow-auto p-1">
        <Field label={t('title')}>{(id) => <Input id={id} value={draft.title ?? ''} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}</Field>
        <Field label={t('type')}>{(id) => <Select id={id} value={draft.type} onValueChange={(v) => setDraft({ ...draft, type: v })} options={WIDGET_TYPES.map((x) => ({ value: x, label: t(`widget.${x}`) }))} />}</Field>
        {draft.type === 'RICH_TEXT' && <Field label={t('text')}>{(id) => <textarea id={id} className="min-h-24 rounded-md border border-border p-2" value={String(cfg.text ?? '')} onChange={(e) => set({ text: e.target.value })} />}</Field>}
        {draft.type === 'IFRAME' && <Field label={t('url')}>{(id) => <Input id={id} type="url" value={String(cfg.url ?? '')} onChange={(e) => set({ url: e.target.value })} />}</Field>}
        {!['RICH_TEXT', 'IFRAME'].includes(draft.type) && (
          <>
            <Field label={t('object')}>{(id) => <Input id={id} placeholder="company" value={String(cfg.object ?? '')} onChange={(e) => set({ object: e.target.value.trim() })} />}</Field>
            {objectMeta.data && <FilterBar fields={fields} value={(cfg.filter ?? {}) as Filter} onChange={(f) => set({ filter: f })} />}
          </>
        )}
        {isChart && objectMeta.data && (
          <>
            <Field label={t('aggregate')}>{(id) => <Select id={id} value={cfg.aggregate?.op ?? 'count'} onValueChange={(op) => set({ aggregate: { ...cfg.aggregate, op } })} options={OPS.map((o) => ({ value: o, label: o }))} />}</Field>
            {cfg.aggregate?.op && cfg.aggregate.op !== 'count' && <Field label={t('aggregateField')}>{(id) => <Select id={id} value={cfg.aggregate?.field ?? NONE} onValueChange={(v) => set({ aggregate: { ...cfg.aggregate, field: v === NONE ? undefined : v } })} options={fopts} />}</Field>}
            {!['KPI', 'GAUGE'].includes(draft.type) && (
              <>
                <Field label={t('groupBy')}>{(id) => <Select id={id} value={cfg.groupBy?.field ?? NONE} onValueChange={(v) => set({ groupBy: v === NONE ? undefined : { field: v } })} options={fopts} />}</Field>
                {dateField(cfg.groupBy?.field) && <Field label={t('granularity')}>{(id) => <Select id={id} value={cfg.groupBy?.granularity ?? 'month'} onValueChange={(g) => set({ groupBy: { ...cfg.groupBy, granularity: g } })} options={GRANULARITIES.map((g) => ({ value: g, label: t(`granularityOpt.${g}`) }))} />}</Field>}
                <Field label={t('secondaryGroupBy')}>{(id) => <Select id={id} value={cfg.secondaryGroupBy?.field ?? NONE} onValueChange={(v) => set({ secondaryGroupBy: v === NONE ? undefined : { field: v } })} options={fopts} />}</Field>
                <Field label={t('sort')}>{(id) => <Select id={id} value={cfg.sort ?? 'valueDesc'} onValueChange={(v) => set({ sort: v })} options={['keyAsc', 'keyDesc', 'valueAsc', 'valueDesc', 'position'].map((x) => ({ value: x, label: t(`sortOpt.${x}`) }))} />}</Field>
                <label className="flex items-center gap-2"><input type="checkbox" checked={!!cfg.cumulative} onChange={(e) => set({ cumulative: e.target.checked })} /> {t('cumulative')}</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={!!cfg.omitNull} onChange={(e) => set({ omitNull: e.target.checked })} /> {t('omitNull')}</label>
              </>
            )}
          </>
        )}
        {draft.type === 'GAUGE' && <Field label={t('target')}>{(id) => <Input id={id} type="number" min={1} value={String(cfg.target ?? '')} onChange={(e) => set({ target: Number(e.target.value) || undefined })} />}</Field>}
        {isHeat && objectMeta.data && (
          <>
            <Field label={t('xField')}>{(id) => <Select id={id} value={cfg.x?.field ?? NONE} onValueChange={(v) => set({ x: v === NONE ? undefined : { field: v } })} options={fopts} />}</Field>
            <Field label={t('yField')}>{(id) => <Select id={id} value={cfg.y?.field ?? NONE} onValueChange={(v) => set({ y: v === NONE ? undefined : { field: v, ...(dateField(v) ? { granularity: 'month' } : {}) } })} options={fopts} />}</Field>
          </>
        )}
        {isCohort && objectMeta.data && <Field label={t('eventField')} hint={t('eventHint')}>{(id) => <Select id={id} value={cfg.eventField ?? NONE} onValueChange={(v) => set({ eventField: v === NONE ? undefined : v })} options={fopts} />}</Field>}
        {draft.type === 'TABLE' && <Field label={t('columns')} hint={t('columnsHint')}>{(id) => <Input id={id} value={((cfg.columns as string[]) ?? []).join(', ')} onChange={(e) => set({ columns: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />}</Field>}
        <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" onClick={() => { onSave({ title: draft.title, type: draft.type, config: draft.config }); onClose(); }}>{t('save')}</Button></div>
      </div>
    </Sheet>
  );
}

export function DashboardPage({ id }: { id: string }) {
  const t = useTranslations('dashboards');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'dashboard', id);
  const dash = useQuery({ queryKey: key, queryFn: async () => (await api.get<ItemResponse<Dashboard>>(`/dashboards/${id}`)).data });
  const [editing, setEditing] = useState(false);
  const [live, setLive] = useState<Record<string, Grid>>({});
  const [filters, setFilters] = useState<DashboardFilter[] | null>(null);
  const [config, setConfig] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const inval = () => qc.invalidateQueries({ queryKey: key });

  const widgets = dash.data?.widgets ?? [];
  const placed = useMemo(() => resolveCollisions(widgets.map((w) => ({ ...w, grid: live[w.id] ?? w.grid }))), [widgets, live]);
  const activeFilters = filters ?? dash.data?.filters ?? [];

  const saveLayout = useMutation({
    mutationFn: (items: { id: string; grid: Grid }[]) => api.put(`/dashboards/${id}/layout`, { items }),
    onSuccess: () => { setLive({}); void inval(); },
    onError: (e) => notify.error(e),
  });
  const addWidget = useMutation({
    mutationFn: async (type: string) => (await api.post<ItemResponse<Widget>>(`/dashboards/${id}/widgets`, { type, title: t(`widget.${type}`), grid: nextSlot(placed), config: {} })).data,
    onSuccess: (w) => { void inval(); setConfig(w.id); },
    onError: (e) => notify.error(e),
  });
  const patchWidget = useMutation({ mutationFn: ({ wid, ...p }: { wid: string } & Partial<Widget>) => api.patch(`/dashboard-widgets/${wid}`, p), onSuccess: inval, onError: (e) => notify.error(e) });
  const removeWidget = useMutation({ mutationFn: (wid: string) => api.delete(`/dashboard-widgets/${wid}`), onSuccess: inval });
  const saveFilters = useMutation({ mutationFn: (f: DashboardFilter[]) => api.patch(`/dashboards/${id}`, { filters: f }), onSuccess: () => { setFilters(null); void inval(); notify.success(t('filtersSaved')); } });

  // Pointer drag: the board is 12 columns wide; deltas convert to cells and commit on release.
  const drag = useCallback((e: React.PointerEvent, w: { id: string; grid: Grid }, mode: 'move' | 'resize') => {
    if (!editing || !boardRef.current) return;
    e.preventDefault();
    const cellW = boardRef.current.clientWidth / 12;
    const sx = e.clientX, sy = e.clientY;
    const base = w.grid;
    let last = base;
    const onMove = (m: PointerEvent) => {
      last = (mode === 'move' ? moveBy : resizeBy)(base, m.clientX - sx, m.clientY - sy, cellW, ROW_H);
      setLive((l) => ({ ...l, [w.id]: last }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const all = resolveCollisions(placed.map((p) => (p.id === w.id ? { ...p, grid: last } : p)), w.id);
      saveLayout.mutate(all.map((p) => ({ id: p.id, grid: p.grid })));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [editing, placed, saveLayout]);

  // Dashboard-wide filters: one filterable field per object, applied to every widget on that object.
  const filterObjects = [...new Set(placed.map((w) => String(w.config.object ?? '')).filter(Boolean))];

  if (dash.isPending) return <div className="p-4"><Skeleton className="h-64 w-full" /></div>;
  if (dash.error) return <div className="p-4"><Banner tone="danger" title={t('loadError')}>{dash.error.message}</Banner></div>;
  const d = dash.data!;
  const height = Math.max(4, ...placed.map((w) => w.grid.y + w.grid.h)) * ROW_H;

  return (
    <div className="flex h-full flex-col overflow-auto">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title'), href: `/${getTenant()}/dashboards` }, { label: d.title }]} /></BreadcrumbSlot>
      <PageActions>
        {editing && <Button size="sm" variant="ghost" leftIcon={<Plus size={14} />} onClick={() => addWidget.mutate('BAR')}>{t('addWidget')}</Button>}
        <Button size="sm" variant={editing ? 'primary' : 'secondary'} onClick={() => setEditing((v) => !v)}>{editing ? t('done') : t('edit')}</Button>
      </PageActions>
      {filterObjects.map((o) => <DashFilterRow key={o} object={o} filters={activeFilters} onChange={setFilters} />)}
      {filters && <div className="flex gap-2 px-3 pb-2"><Button size="sm" variant="primary" onClick={() => saveFilters.mutate(filters)}>{t('saveFilters')}</Button><Button size="sm" variant="ghost" onClick={() => setFilters(null)}>{t('reset')}</Button></div>}
      <div ref={boardRef} className="relative m-3" style={{ height }} data-testid="board">
        {placed.map((w) => (
          <section
            key={w.id}
            aria-label={w.title ?? w.type}
            data-testid={`widget-${w.id}`}
            className={`absolute overflow-hidden rounded-lg border bg-surface p-2 shadow-sm ${editing ? 'cursor-move border-primary' : 'border-border'}`}
            style={{ left: `${(w.grid.x / 12) * 100}%`, width: `${(w.grid.w / 12) * 100}%`, top: w.grid.y * ROW_H, height: w.grid.h * ROW_H, padding: 8 }}
            onPointerDown={(e) => { if ((e.target as HTMLElement).closest('button,a,input,select')) return; drag(e, w, 'move'); }}
          >
            <header className="mb-1 flex items-center justify-between gap-1">
              <h3 className="truncate font-medium">{w.title}</h3>
              {editing && (
                <span className="flex">
                  <IconButton label={t('configureWidget')} size="sm" variant="ghost" icon={<Settings2 size={14} />} onClick={() => setConfig(w.id)} />
                  <IconButton label={t('removeWidget')} size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => removeWidget.mutate(w.id)} />
                </span>
              )}
            </header>
            <div className="h-[calc(100%-2rem)]"><WidgetBody w={w} filters={activeFilters} /></div>
            {editing && <div role="separator" aria-label={t('resize')} className="absolute right-0 bottom-0 size-4 cursor-se-resize bg-primary/40" onPointerDown={(e) => { e.stopPropagation(); drag(e, w, 'resize'); }} />}
          </section>
        ))}
      </div>
      {(saveLayout.isPending || addWidget.isPending) && <Spinner />}
      {config && widgets.find((w) => w.id === config) && (
        <ConfigPanel widget={widgets.find((w) => w.id === config)!} onClose={() => setConfig(null)} onSave={(p) => patchWidget.mutate({ wid: config, ...p })} />
      )}
    </div>
  );
}

function DashFilterRow({ object, filters, onChange }: { object: string; filters: DashboardFilter[]; onChange: (f: DashboardFilter[]) => void }) {
  const meta = useObjectMeta(object);
  const mine = filters.filter((f) => f.object === object);
  const value = useMemo(() => Object.assign({}, ...mine.map((f) => ({ [f.field]: f.condition }))) as Filter, [mine]);
  if (!meta.data) return null;
  return (
    <div className="flex items-center gap-2 px-3 pt-2">
      <span className="text-sm text-fg-muted">{meta.data.labelPlural}</span>
      <FilterBar
        fields={meta.data.fields ?? []}
        value={value}
        onChange={(f) => {
          const next: DashboardFilter[] = Object.entries(f).flatMap(([field, cond]) => (cond && typeof cond === 'object' && !Array.isArray(cond) && field !== 'and' && field !== 'or' && field !== 'not' ? [{ id: `${object}.${field}`, object, field, condition: cond as Record<string, unknown> }] : []));
          onChange([...filters.filter((x) => x.object !== object), ...next]);
        }}
      />
    </div>
  );
}
