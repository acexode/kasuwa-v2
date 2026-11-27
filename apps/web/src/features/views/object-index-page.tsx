'use client';

import { Download, Trash2, Upload, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Banner, Breadcrumb, Button, Dialog, EmptyState, Select, Skeleton } from '@kasuwa/ui';
import type { FieldMetadata, Filter } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { useObjectMeta } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { openSidePanel } from '@/shell/registry/side-panels';
import { AGGREGATE_LABELS, formatAggregate } from './aggregates';
import { CalendarView } from './calendar-view';
import { flattenPages, useAggregate, useColumnAggregates, useBulk, usePatchRecord, useRealtimeRecords, useRecordList, useViewMutations, useViews } from './data';
import { ExportDialog } from './export-dialog';
import { FilterBar } from './filter-builder';
import { rangeFilter, visibleRange, type CalendarLayout } from './grouping';
import { KanbanView } from './kanban-view';
import { ListView } from './list-view';
import { MapView } from '@/features/map/map-view';
import { combineFilters, decodeFilter, encodeFilter, isEmptyFilter, searchFilter } from './model';
import { TableView } from './table-view';
import { FieldsMenu, SearchBox, SortMenu, ViewSettingsMenu } from './toolbar';
import { initialState, isDirty, visibleFields, type ViewState } from './view-state';
import { ViewSwitcher } from './view-switcher';

const TEXT_TYPES = ['TEXT', 'FULL_NAME', 'EMAILS', 'PHONES'];
const textPath = (f: FieldMetadata) => (f.type === 'FULL_NAME' ? [`${f.apiName}.firstName`, `${f.apiName}.lastName`] : f.type === 'EMAILS' ? [`${f.apiName}.primaryEmail`] : f.type === 'PHONES' ? [`${f.apiName}.primaryPhoneNumber`] : [f.apiName]);

function FooterAggregate({ object, filter, field, op }: { object: string; filter: Filter | undefined; field: FieldMetadata; op: string }) {
  const fmt = useFormat();
  const q = useAggregate(object, filter, op, field.apiName);
  return (
    <span className="truncate text-sm" data-testid={`agg-${field.apiName}`} title={AGGREGATE_LABELS[op]}>
      <span className="text-fg-muted">{AGGREGATE_LABELS[op]} </span>
      <strong>{q.isPending ? '…' : formatAggregate(op, field.type, q.data ?? null, fmt)}</strong>
    </span>
  );
}

/** The object index page: view switcher, filters, and the table / kanban / calendar / list body. */
export function ObjectIndexPage({ object }: { object: string }) {
  const t = useTranslations('views');
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { tenant } = useParams<{ tenant: string }>();
  const confirm = useConfirm();
  const meta = useObjectMeta(object);
  const views = useViews(object);
  const mutations = useViewMutations(object);
  const patch = usePatchRecord(object);
  const bulk = useBulk(object);
  useRealtimeRecords(object);

  const fields = meta.data?.fields ?? [];
  const list = views.data ?? [];
  const viewId = search.get('view') ?? list[0]?.id;
  const view = list.find((v) => v.id === viewId) ?? list[0];

  const urlFilter = useMemo(() => decodeFilter(search.get('filter')), [search]);
  const [state, setStateRaw] = useState<ViewState | null>(null);
  const [q, setQ] = useState('');
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [anchor, setAnchor] = useState(() => new Date());
  const [exporting, setExporting] = useState(search.get('export') === '1');
  const [setting, setSetting] = useState(false);
  const [setField, setSetField] = useState<string | null>(null);
  const [setValue, setSetValue] = useState<string | null>(null);

  // Re-seed the editable state when the user switches views or the saved view / metadata changes.
  useEffect(() => {
    if (view && fields.length) setStateRaw(initialState(view, fields, urlFilter));
    setSelection(new Set());
  }, [view?.id, fields.length, JSON.stringify(view)]);

  const setState = useCallback((fn: (s: ViewState) => ViewState) => setStateRaw((s) => (s ? fn(s) : s)), []);

  const setUrlFilter = useCallback(
    (f: Filter) => {
      setState((s) => ({ ...s, filter: f }));
      const p = new URLSearchParams(search.toString());
      const enc = JSON.stringify(f) === JSON.stringify(view?.filter ?? {}) ? null : encodeFilter(f);
      if (enc) p.set('filter', enc);
      else p.delete('filter');
      router.replace(`${pathname}?${p.toString()}`, { scroll: false });
    },
    [pathname, router, search, setState, view?.filter],
  );

  const selectView = (id: string) => {
    const p = new URLSearchParams();
    p.set('view', id);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  };

  const titleField = useMemo(() => {
    const api = state?.settings.titleField ?? meta.data?.labelIdentifierField ?? 'name';
    return fields.find((f) => f.apiName === api) ?? fields.find((f) => f.type === 'TEXT' || f.type === 'FULL_NAME');
  }, [state?.settings.titleField, meta.data?.labelIdentifierField, fields]);

  const searchPaths = useMemo(() => fields.filter((f) => TEXT_TYPES.includes(f.type) && f.isActive).flatMap(textPath), [fields]);
  const calendarField = fields.find((f) => f.apiName === state?.settings.calendarStartField);
  const layout: CalendarLayout = state?.settings.calendarLayout ?? 'month';

  const baseFilter = useMemo(() => combineFilters(state?.filter, searchFilter(q, searchPaths)), [state?.filter, q, searchPaths]);
  const queryFilter = useMemo(() => {
    if (view?.type === 'CALENDAR' && calendarField && (calendarField.type === 'DATE' || calendarField.type === 'DATE_TIME')) {
      return combineFilters(baseFilter, rangeFilter(calendarField.apiName, calendarField.type, visibleRange(anchor, layout, 1)) as Filter);
    }
    return baseFilter;
  }, [baseFilter, view?.type, calendarField, anchor, layout]);

  const sorts = useMemo(() => {
    if (!state) return [];
    const g = state.groupBy[0];
    // Grouped tables sort by the group first so groups are contiguous across pages.
    // Boards keep cards in the order of their record position unless the user sorts explicitly.
    if (view?.type === 'KANBAN' && !state.sorts.length) return [{ field: 'position', dir: 'asc' as const }];
    return g && view?.type !== 'KANBAN' ? [{ field: g.field, dir: g.order === 'desc' ? ('desc' as const) : ('asc' as const) }, ...state.sorts.filter((s) => s.field !== g.field)] : state.sorts;
  }, [state, view?.type]);

  const kanbanAgg = view?.type === 'KANBAN' ? state?.settings.kanbanAggregate : undefined;
  const columnTotals = useColumnAggregates(object, queryFilter, view?.type === 'KANBAN' ? state?.settings.kanbanField : undefined, kanbanAgg);
  const records = useRecordList(object, { filter: queryFilter, sort: sorts }, !!state && !!view);
  const rows = useMemo(() => flattenPages(records.data), [records.data]);
  const total = records.data?.pages[0]?.totalCount ?? rows.length;
  const dirty = !!(state && view && isDirty(state, view, fields));
  const onEnd = useCallback(() => { if (records.hasNextPage && !records.isFetchingNextPage) void records.fetchNextPage(); }, [records]);

  const open = useCallback((r: { id: string }) => openSidePanel('record', { object, id: r.id, tenant }), [object, tenant]);
  const editPatch = useCallback((r: { id: string; updatedAt?: string }, p: Record<string, unknown>) => {
    patch.mutate({ id: r.id, patch: p, updatedAt: r.updatedAt }, { onError: (e) => notify.error(e) });
  }, [patch]);

  const save = async () => {
    if (!view || !state) return;
    try {
      await mutations.update.mutateAsync({ id: view.id, filter: state.filter, sorts: state.sorts, groupBy: state.groupBy, settings: state.settings, fields: state.fields });
      const p = new URLSearchParams(search.toString());
      p.delete('filter');
      router.replace(`${pathname}?${p.toString()}`, { scroll: false });
      notify.success(t('viewSaved'));
    } catch (e) { notify.error(e); }
  };

  const target = allMatching ? { filter: baseFilter ?? {} } : { ids: [...selection] };
  const selectedCount = allMatching ? total : selection.size;

  const doDelete = async () => {
    if (!(await confirm({ title: t('deleteRecordsTitle', { count: selectedCount }), description: t('deleteRecordsBody'), confirmLabel: t('delete'), danger: true }))) return;
    try {
      const r = await bulk.remove.mutateAsync(target);
      notify.success(t('deleted', { count: r.succeeded }));
      setSelection(new Set());
      setAllMatching(false);
    } catch (e) { notify.error(e); }
  };

  const doSet = async () => {
    if (!setField) return;
    try {
      const f = fields.find((x) => x.apiName === setField)!;
      const value = f.type === 'BOOLEAN' ? setValue === 'true' : f.type === 'NUMBER' ? Number(setValue) : setValue;
      const r = await bulk.update.mutateAsync({ ...target, set: { [setField]: value } });
      notify.success(t('updated', { count: r.succeeded }));
      if (r.failed.length) notify.warning(t('someFailed', { count: r.failed.length }), r.failed[0]?.error);
      setSetting(false);
      setSelection(new Set());
      setAllMatching(false);
    } catch (e) { notify.error(e); }
  };

  const title = meta.data?.labelPlural ?? object;
  const loadError = meta.error ?? views.error ?? records.error;
  const cols = state ? visibleFields(state, fields) : [];
  const editableSet = fields.filter((f) => f.isActive && !f.isSystem && ['TEXT', 'NUMBER', 'SELECT', 'BOOLEAN', 'DATE'].includes(f.type));
  const setTarget = fields.find((f) => f.apiName === setField);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot><Breadcrumb items={[{ label: title }]} navLabel={t('breadcrumb')} /></BreadcrumbSlot>
      <PageActions>
        <Button size="sm" variant="ghost" leftIcon={<Upload size={14} />} onClick={() => router.push(`/${tenant}/objects/${object}/import`)}>{t('import')}</Button>
        <Button size="sm" variant="ghost" leftIcon={<Download size={14} />} onClick={() => setExporting(true)}>{t('export')}</Button>
      </PageActions>

      {loadError ? (
        <div className="p-4"><Banner tone="danger" title={t('loadError')}>{loadError.message}</Banner></div>
      ) : !meta.data || !view || !state ? (
        meta.data === null ? <EmptyState title={t('unknownObject', { object })} /> : <div className="flex flex-col gap-2 p-4" aria-busy>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
            <ViewSwitcher object={object} objectId={meta.data.id} views={list} currentId={view.id} fields={fields} canShare onSelect={selectView} openCreate={search.get('newView') === '1'} seed={{ filter: state.filter, sorts: state.sorts, groupBy: state.groupBy }} />
            <div className="ml-auto flex items-center gap-1">
              {dirty && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => { setStateRaw(initialState(view, fields, null)); router.replace(pathname, { scroll: false }); }}>{t('reset')}</Button>
                  <Button size="sm" variant="primary" onClick={save} disabled={mutations.update.isPending}>{t('saveView')}</Button>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
            <SearchBox value={q} onChange={setQ} />
            <FilterBar fields={fields} value={state.filter} onChange={setUrlFilter} />
            <div className="ml-auto flex items-center gap-1">
              {view.type === 'TABLE' || view.type === 'LIST' ? <SortMenu fields={fields} state={state} setState={setState} /> : null}
              {view.type === 'TABLE' && <FieldsMenu fields={fields} state={state} setState={setState} />}
              <ViewSettingsMenu type={view.type} fields={fields} state={state} setState={setState} />
            </div>
          </div>

          {selectedCount > 0 && (
            <div className="flex items-center gap-2 border-b border-border bg-primary-subtle px-3 py-1.5" role="toolbar" aria-label={t('bulkActions')}>
              <strong>{t('selected', { count: selectedCount })}</strong>
              {!allMatching && total > selection.size && records.data && <Button size="sm" variant="ghost" onClick={() => setAllMatching(true)}>{t('selectAllMatching', { count: total })}</Button>}
              <Button size="sm" variant="secondary" onClick={() => { setSetField(editableSet[0]?.apiName ?? null); setSetValue(null); setSetting(true); }}>{t('setField')}</Button>
              <Button size="sm" variant="secondary" leftIcon={<Download size={14} />} onClick={() => setExporting(true)}>{t('export')}</Button>
              <Button size="sm" variant="danger" leftIcon={<Trash2 size={14} />} onClick={doDelete}>{t('delete')}</Button>
              <Button size="sm" variant="ghost" leftIcon={<X size={14} />} onClick={() => { setSelection(new Set()); setAllMatching(false); }}>{t('clearSelection')}</Button>
            </div>
          )}

          {records.isPending ? (
            <div className="flex flex-col gap-2 p-4" aria-busy>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          ) : view.type === 'KANBAN' ? (
            <KanbanView
              fields={fields} settings={state.settings} rows={rows} titleField={titleField} cardFields={cols.map((c) => c.field).filter((f) => f.id !== titleField?.id).slice(0, 3)}
              hidden={state.groupBy[0]?.hidden} onOpenRecord={open} onEndReached={onEnd} totals={columnTotals.data}
              onMove={(r, field, value, position) => editPatch(r, { [field]: value, ...(position !== undefined ? { position } : {}) })}
            />
          ) : view.type === 'CALENDAR' ? (
            <CalendarView
              fields={fields} settings={state.settings} rows={rows} titleField={titleField} anchor={anchor} onAnchorChange={setAnchor}
              onLayoutChange={(l) => setState((s) => ({ ...s, settings: { ...s.settings, calendarLayout: l } }))}
              onReschedule={editPatch} onOpenRecord={open}
            />
          ) : view.type === 'MAP' ? (
            <MapView fields={fields} settings={state.settings} rows={rows} titleField={titleField} onOpenRecord={open} />
          ) : view.type === 'LIST' ? (
            <ListView
              rows={rows} titleField={titleField} subFields={cols.map((c) => c.field).filter((f) => f.id !== titleField?.id)} selection={selection}
              onToggle={(id, on) => setSelection((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })} onOpenRecord={open} onEndReached={onEnd}
            />
          ) : (
            <TableView
              ariaLabel={title} fields={fields} state={state} setState={setState} rows={rows} loading={records.isFetchingNextPage} onEndReached={onEnd}
              selection={selection} onSelectionChange={(s) => { setSelection(s); setAllMatching(false); }} onOpenRecord={open} onPatch={editPatch}
              empty={<EmptyState title={isEmptyFilter(queryFilter) ? t('empty') : t('noMatches')} description={isEmptyFilter(queryFilter) ? t('emptyHint') : t('noMatchesHint')} />}
              renderFooter={(f, op) => <FooterAggregate object={object} filter={queryFilter} field={f} op={op} />}
            />
          )}

          <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1.5 text-sm">
            <span data-testid="row-count">{t('rowCount', { loaded: rows.length, total })}</span>
          </footer>
        </>
      )}

      <ExportDialog open={exporting} onOpenChange={setExporting} object={object} viewId={view?.id} filter={selection.size ? undefined : queryFilter} sort={state?.sorts} columns={state ? cols.map((c) => c.field.apiName) : undefined} ids={selection.size && !allMatching ? [...selection] : undefined} />
      <Dialog
        open={setting}
        onOpenChange={setSetting}
        title={t('setFieldTitle', { count: selectedCount })}
        footer={<><Button variant="ghost" onClick={() => setSetting(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!setField || bulk.update.isPending} onClick={doSet}>{t('apply')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Select aria-label={t('field')} value={setField ?? undefined} onValueChange={(v) => { setSetField(v); setSetValue(null); }} options={editableSet.map((f) => ({ value: f.apiName, label: f.label }))} />
          {setTarget?.type === 'SELECT' && <Select aria-label={t('value')} value={setValue ?? undefined} onValueChange={setSetValue} options={(setTarget.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />}
          {setTarget?.type === 'BOOLEAN' && <Select aria-label={t('value')} value={setValue ?? undefined} onValueChange={setSetValue} options={[{ value: 'true', label: t('yes') }, { value: 'false', label: t('no') }]} />}
          {setTarget && !['SELECT', 'BOOLEAN'].includes(setTarget.type) && <input aria-label={t('value')} className="h-8 rounded-md border border-border px-2" value={setValue ?? ''} onChange={(e) => setSetValue(e.target.value)} />}
        </div>
      </Dialog>
    </div>
  );
}

