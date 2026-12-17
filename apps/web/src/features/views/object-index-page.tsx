'use client';

import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Banner, Breadcrumb, Button, Dialog, DropdownMenu, EmptyState, NoResultsIcon, Select, Skeleton, DownloadIcon, HashIcon, PlusIcon, UploadIcon, CloseIcon, getIcon } from '@kasuwa/ui';

import type { FieldMetadata, Filter, RecordRow } from '@/lib/contracts';
import { useFormat, usePreferences } from '@/lib/preferences';
import { useLeaveGuard } from '@/lib/use-leave-guard';
import { useConfirm } from '@/shell/confirm';
import { pickDefaultView } from '@/lib/personal-behaviour';
import { useObjectMeta } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { useAccess } from '@/features/actions/access';
import { titleValue } from '@/features/actions/action-model';
import { ApiError } from '@/lib/api';
import { InlineNewRow, useCreateRecord } from '@/features/actions/create-record';
import { SPLIT_OPEN_EVENT, type SplitOpenDetail } from '@/features/actions/open-created';
import { ObjectOptionsMenu } from '@/features/actions/options-menu';
import { RowContextMenu } from '@/features/actions/row-context-menu';
import { useActionCommands } from '@/features/actions/use-action-commands';
import { useRecordActions } from '@/features/actions/use-record-actions';
import { recordLabel } from '@/features/record-page/record-label';
import { setRecordNavContext, viewQuery } from '@/features/record-page/record-nav';
import { useShortcut } from '@/shell/shortcuts';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { openSidePanel } from '@/shell/registry/side-panels';
import { publishAiContext, registerFilterApplier } from '@/features/ai/context';
import { AGGREGATE_LABELS, formatAggregate } from './aggregates';
import { flattenPages, useAggregate, useColumnAggregates, useBulk, usePatchRecord, useRealtimeRecords, useRecordList, useViewMutations, useViews } from './data';
import { TAGGABLE } from './use-bulk-tags';
import { FilterBar } from './filter-builder';
import { rangeFilter, visibleRange, type CalendarLayout } from './grouping';
import { ListView } from './list-view';
import { MapView } from '@/features/map/map-view';
import { combineFilters, decodeFilter, encodeFilter, isEmptyFilter, searchFilter } from './model';
import { TableView } from './table-view';
import { FieldsMenu, SearchBox, SortMenu, ViewSettingsMenu } from './toolbar';
import { initialState, isDirty, visibleFields, type ViewState } from './view-state';
import { ViewSwitcher, ViewTypeSwitch } from './view-switcher';
import { idxBtn, idxPrimary } from './index-ui';
import { pinnedPipeline, useUsdRate, usePipelines, type StageInfo } from './deals-header';
import type { GateItem } from './stage-gate-panel';
import { gateItemsFor, gateSize } from './stage-requirements';
import { PaginationFooter, PAGE_SIZES, type PageSize } from './pagination';
import { PERSON_LIKE } from './title-cell';


/** The ledger drawn in the record-index empty design (monochrome stroke, one jade tick). */

// Views, dialogs and the split-pane record load when first shown: most visits use only the default table view.
const RecordPage = dynamic(() => import('@/features/record-page/record-page').then((m) => m.RecordPage), { ssr: false });
const KanbanView = dynamic(() => import('./kanban-view').then((m) => m.KanbanView), { ssr: false, loading: () => <Skeleton className="m-4 h-64" /> });
const CalendarView = dynamic(() => import('./calendar-view').then((m) => m.CalendarView), { ssr: false, loading: () => <Skeleton className="m-4 h-64" /> });
const ExportDialog = dynamic(() => import('./export-dialog').then((m) => m.ExportDialog), { ssr: false });
const BulkTagsDialog = dynamic(() => import('./bulk-tags-dialog').then((m) => m.BulkTagsDialog), { ssr: false });
const DealSummary = dynamic(() => import('./deals-header-ui').then((m) => m.DealSummary), { ssr: false });
const OwnerRow = dynamic(() => import('./deals-header-ui').then((m) => m.OwnerRow), { ssr: false });
const PipelineChip = dynamic(() => import('./deals-header-ui').then((m) => m.PipelineChip), { ssr: false });
const UsdSwitch = dynamic(() => import('./deals-header-ui').then((m) => m.UsdSwitch), { ssr: false });
const SelectionBar = dynamic(() => import('@/features/actions/selection-bar').then((m) => m.SelectionBar), { ssr: false });
const StageGatePanel = dynamic(() => import('./stage-gate-panel').then((m) => m.StageGatePanel), { ssr: false });

/** True once `open` has been true, so a lazy dialog mounts on first use and keeps its close animation after. */
function useEverOpen(open: boolean): boolean {
  const seen = useRef(false);
  if (open) seen.current = true;
  return seen.current;
}

const EmptyLedger = () => (
  <svg width="120" height="88" viewBox="0 0 120 88" role="img" aria-label="" aria-hidden>
    <g fill="none" stroke="var(--k-slate)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="18" y="10" width="84" height="68" rx="4" /><path d="M18 26h84M30 40h44M30 52h36M30 64h28" /></g>
    <path d="M84 52l6 6 12-14" fill="none" stroke="var(--k-jade)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const PEOPLE_OBJECTS = PERSON_LIKE;
const USD_KEY = 'kasuwa.deals.showUsd';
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

const noPatch = () => undefined;

/** Under 768px a table is unusable; tables render as the touch list there (the saved view is untouched). */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const m = window.matchMedia('(max-width: 767px)');
    setNarrow(m.matches);
    const on = () => setNarrow(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

/** The object index page: view switcher, filters, and the table / kanban / calendar / list body. */
export function ObjectIndexPage({ object }: { object: string }) {
  const t = useTranslations('views');
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { tenant } = useParams<{ tenant: string }>();
  const meta = useObjectMeta(object);
  const views = useViews(object);
  const mutations = useViewMutations(object);
  const patch = usePatchRecord(object);
  const bulk = useBulk(object);
  const confirm = useConfirm();
  useRealtimeRecords(object);

  const fields = meta.data?.fields ?? [];
  const list = views.data ?? [];
  const viewId = search.get('view') ?? list[0]?.id;
  const { confirmBulk, rowsPerPage, save: savePrefs, openRecordsIn, newTabOnModClick, dealsView } = usePreferences();
  const view = list.find((v) => v.id === viewId) ?? pickDefaultView(list, object, dealsView);

  const urlFilter = useMemo(() => decodeFilter(search.get('filter')), [search]);
  const [state, setStateRaw] = useState<ViewState | null>(null);
  const [q, setQ] = useState('');
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [tagging, setTagging] = useState(false);
  const [allMatching, setAllMatching] = useState(false);
  const [anchor, setAnchor] = useState(() => new Date());
  const [exporting, setExporting] = useState(search.get('export') === '1');
  const everExported = useEverOpen(exporting);
  const everTagged = useEverOpen(tagging);
  const [setting, setSetting] = useState(false);
  const [setField, setSetField] = useState<string | null>(null);
  const [setValue, setSetValue] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const trash = search.get('deleted') === '1';
  const { can, has } = useAccess();
  const actionsT = useTranslations('actions');
  const tagsT = useTranslations('w24cSales.tags');
  const narrow = useNarrow();
  const [page, setPage] = useState(1);
  // App preferences > "Rows per page" is the default; changing it in the footer changes that preference.
  const pageSize: PageSize = (PAGE_SIZES as readonly number[]).includes(rowsPerPage) ? (rowsPerPage as PageSize) : 25;
  const changePageSize = (n: PageSize) => {
    setPage(1);
    void savePrefs({ rowsPerPage: n });
  };
  const [splitId, setSplitId] = useState<string | null>(null);
  // A record just created in "split" mode opens beside this list.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<SplitOpenDetail>).detail;
      if (d.object !== object || trash) return;
      d.handled = true;
      setSplitId(d.id);
    };
    window.addEventListener(SPLIT_OPEN_EVENT, on);
    return () => window.removeEventListener(SPLIT_OPEN_EVENT, on);
  }, [object, trash]);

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

  const setTrash = (on: boolean) => {
    const p = new URLSearchParams(search.toString());
    if (on) p.set('deleted', '1');
    else p.delete('deleted');
    setSelection(new Set());
    setAllMatching(false);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  };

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
    if (trash) return combineFilters(baseFilter, { deletedAt: { isNotEmpty: true } } as Filter);
    if (view?.type === 'CALENDAR' && calendarField && (calendarField.type === 'DATE' || calendarField.type === 'DATE_TIME')) {
      return combineFilters(baseFilter, rangeFilter(calendarField.apiName, calendarField.type, visibleRange(anchor, layout, 1)) as Filter);
    }
    return baseFilter;
  }, [baseFilter, view?.type, calendarField, anchor, layout, trash]);

  const sorts = useMemo(() => {
    if (!state) return [];
    const g = state.groupBy[0];
    // Grouped tables sort by the group first so groups are contiguous across pages.
    // Boards keep cards in the order of their record position unless the user sorts explicitly.
    if (view?.type === 'KANBAN' && !state.sorts.length) return [{ field: 'position', dir: 'asc' as const }];
    return g && view?.type !== 'KANBAN' ? [{ field: g.field, dir: g.order === 'desc' ? ('desc' as const) : ('asc' as const) }, ...state.sorts.filter((s) => s.field !== g.field)] : state.sorts;
  }, [state, view?.type]);

  const deals = object === 'opportunity';
  const stageField = deals ? (state?.settings.kanbanField ?? 'stage') : undefined;
  // Deals show per-stage totals on the board and in the summary line of every view; other boards use the view's own aggregate.
  const kanbanAgg = deals ? { op: 'sum', field: 'amount' } : view?.type === 'KANBAN' ? state?.settings.kanbanAggregate : undefined;
  const columnTotals = useColumnAggregates(object, queryFilter, deals ? stageField : view?.type === 'KANBAN' ? state?.settings.kanbanField : undefined, kanbanAgg);
  const records = useRecordList(object, { filter: queryFilter, sort: sorts, withDeleted: trash }, !!state && !!view);
  const rows = useMemo(() => flattenPages(records.data), [records.data]);
  const total = records.data?.pages[0]?.totalCount ?? rows.length;
  const dirty = !!(state && view && isDirty(state, view, fields));
  useLeaveGuard(dirty && !trash);
  const showsTable = trash || (view?.type === 'TABLE' && !narrow);
  const pageRows = useMemo(() => (showsTable ? rows.slice((page - 1) * pageSize, page * pageSize) : rows), [showsTable, rows, page, pageSize]);
  // Rows arrive in cursor pages of 100; load on until the page being shown is full.
  useEffect(() => {
    if (showsTable && rows.length < page * pageSize && records.hasNextPage && !records.isFetchingNextPage) void records.fetchNextPage();
  }, [showsTable, rows.length, page, pageSize, records.hasNextPage, records.isFetchingNextPage]);
  // A new filter, search or view starts again at page 1.
  useEffect(() => setPage(1), [view?.id, JSON.stringify(state?.filter), q, trash, JSON.stringify(sorts)]);
  const onEnd = useCallback(() => { if (records.hasNextPage && !records.isFetchingNextPage) void records.fetchNextPage(); }, [records]);

  const allDeals = useAggregate(object, undefined, deals ? 'count' : null, 'id');
  const pipelines = usePipelines();
  const [showUsd, setShowUsdRaw] = useState(false);
  useEffect(() => { try { setShowUsdRaw(localStorage.getItem(USD_KEY) === '1'); } catch { /* storage unavailable */ } }, []);
  const setShowUsd = (v: boolean) => { setShowUsdRaw(v); try { localStorage.setItem(USD_KEY, v ? '1' : '0'); } catch { /* storage unavailable */ } };
  const fmtNow = useFormat();
  const fx = useUsdRate(fmtNow.currency, deals && showUsd);
  const usdRate = showUsd && fx.data ? fx.data.rate : null;
  const activePipeline = useMemo(() => {
    const list = pipelines.data ?? [];
    return list.find((p) => p.id === pinnedPipeline(state?.filter)) ?? list.find((p) => p.isDefault) ?? list[0];
  }, [pipelines.data, state?.filter]);
  const stageOptions = fields.find((f) => f.apiName === (state?.settings.kanbanField ?? 'stage'))?.options ?? [];
  const stageInfos = useMemo<StageInfo[]>(() => stageOptions.map((o) => ({ value: o.value, probability: o.probability ?? 0, won: o.value === 'WON' || o.probability === 100, lost: o.value === 'LOST' })), [stageOptions]);
  // Stage keys of the pipeline match the stage options; a stage with a checklist or required fields is "gated" (shows a lock, asks on entry).
  const gates = useMemo(() => new Map((activePipeline?.stages ?? []).filter((st) => gateSize(st) > 0).map((st) => [st.key, gateSize(st)])), [activePipeline]);
  const [gate, setGate] = useState<{ row: RecordRow; field: string; value: string | null; position?: number; items: GateItem[] } | null>(null);
  const gatePanel = (inline: boolean) => gate && (
        <StageGatePanel
          inline={inline} open row={gate.row} fields={fields}
          title={recordLabel(meta.data, gate.row, gate.row.id.slice(0, 8))}
          fromLabel={stageOptions.find((o) => o.value === gate.row[gate.field])?.label ?? ''}
          toLabel={stageOptions.find((o) => o.value === gate.value)?.label ?? ''}
          items={gate.items}
          onClose={() => setGate(null)}
          // The panel stays open with the server's reason if the API still rejects the move.
          onComplete={async (typed) => {
            await patch.mutateAsync({ id: gate.row.id, patch: { [gate.field]: gate.value, ...typed, ...(gate.position !== undefined ? { position: gate.position } : {}) }, updatedAt: gate.row.updatedAt });
            setGate(null);
          }}
        />
  );
  const moveCard = (r: RecordRow, field: string, value: string | null, position?: number) => {
    const items = deals && value && r[field] !== value ? gateItemsFor(activePipeline?.stages ?? [], value, r, typeof r[field] === 'string' ? (r[field] as string) : null, fields) : [];
    if (items.length > 0) { setGate({ row: r, field, value, position, items }); return; }
    editPatch(r, { [field]: value, ...(position !== undefined ? { position } : {}) });
  };

  // Hand the record page / side panel the ids in the order this view shows them (its sort and filter).
  const rowIdsKey = rows.map((r) => r.id).join(',');
  useEffect(() => {
    if (!trash && rows.length) setRecordNavContext(object, rows.map((r) => r.id), total, view ? { id: view.id, name: view.name } : undefined);
  }, [object, rowIdsKey, total, trash, view?.id, view?.name]);
  // Records opened in full carry the view (and an unsaved filter) in the URL, so the page can say "3 of 120 in <view>".
  const recordHref = useCallback((id: string) => `/${tenant}/objects/${object}/${id}${viewQuery(view, search.get('filter'))}`, [tenant, object, view?.id, search]);

  // App preferences > "Records open in": side panel, full page, or beside the list.
  const open = useCallback((r: { id: string }) => {
    if (openRecordsIn === 'page') router.push(recordHref(r.id));
    else if (openRecordsIn === 'split') setSplitId(r.id);
    else openSidePanel('record.preview', { object, id: r.id, tenant });
  }, [openRecordsIn, router, recordHref, object, tenant]);
  // Ctrl/Cmd-click and middle-click on a record open its full page in a new tab (rows carry data-record-id).
  const newTab = (e: React.MouseEvent) => {
    if (!newTabOnModClick) return;
    const id = (e.target as HTMLElement).closest?.('[data-record-id]')?.getAttribute('data-record-id');
    const modifier = e.button === 1 || e.metaKey || e.ctrlKey;
    if (!id || !modifier) return;
    e.preventDefault();
    e.stopPropagation();
    window.open(recordHref(id), '_blank', 'noopener');
  };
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

  const doSet = async () => {
    if (!setField) return;
    if (confirmBulk && selectedCount > 50 && !(await confirm({ title: t('confirmBulkSetTitle', { count: selectedCount }), description: t('confirmBulkSetBody'), confirmLabel: t('apply') }))) return;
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

  const editableSet = fields.filter((f) => f.isActive && !f.isSystem && ['TEXT', 'NUMBER', 'SELECT', 'BOOLEAN', 'DATE'].includes(f.type));
  const clearSelection = useCallback(() => { setSelection(new Set()); setAllMatching(false); }, []);
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const recordActions = useRecordActions({
    object, fields, ids: [...selection], count: selectedCount, target, allMatching, trash,
    labelOf: (id) => recordLabel(meta.data, rowById.get(id), id.slice(0, 8)),
    onDone: clearSelection,
    onExport: () => setExporting(true),
    onSetField: () => { setSetField(editableSet[0]?.apiName ?? null); setSetValue(null); setSetting(true); },
  });

  const taggable = (TAGGABLE as readonly string[]).includes(object) && !trash && !allMatching && selection.size <= 200 && can(object, 'update');
  const tagAction = taggable ? { id: 'tag', label: tagsT('action'), icon: HashIcon, run: () => setTagging(true) } : null;
  useActionCommands('selection', recordActions.actions, selectedCount, { object, ids: [...selection] });
  const singular = object === 'opportunity' && meta.data?.labelSingular === 'Opportunity' ? t('dealsSingular') : (meta.data?.labelSingular ?? object);
  const canCreate = can(object, 'create') && !trash;
  const openForm = useCallback((defaults?: Record<string, unknown>) => { setCreating(false); openSidePanel('actions.create', { object, defaults }); }, [object]);
  const createRecord = useCreateRecord(object);
  const createCard = useCallback(async (field: string, value: string | null, text: string) => {
    const values: Record<string, unknown> = { ...(titleField ? { [titleField.apiName]: titleValue(titleField.type, text) } : {}), ...(value !== null ? { [field]: value } : {}) };
    try { await createRecord.mutateAsync(values); return true; } catch (e) {
      if (e instanceof ApiError && e.isValidation) { openForm(values); return true; }
      notify.error(e);
      return false;
    }
  }, [createRecord, titleField, openForm]);
  useShortcut('c', () => setCreating(true), { description: t('createShortcutHelp'), scope: 'global', allowInInput: false });
  useShortcut('mod+enter', () => setCreating(true), { description: t('createShortcutHelp'), scope: 'global', allowInInput: false });

  // The product calls opportunities "Deals" (nav, home, reports); a tenant that renamed the object keeps its own label.
  const rawTitle = meta.data?.labelPlural ?? object;
  const title = object === 'opportunity' && rawTitle === 'Opportunities' ? t('dealsPlural') : rawTitle;

  // Ask AI reads what this page shows and can change its unsaved filter (the Undo restores the previous one).
  const filterNow = useRef<Filter | undefined>(undefined);
  filterNow.current = state?.filter;
  const setUrlFilterRef = useRef(setUrlFilter);
  setUrlFilterRef.current = setUrlFilter;
  const ctxKey = JSON.stringify([view?.id, state?.filter, sorts, q, total, [...selection]]);
  useEffect(() => {
    if (!view || !state) return;
    return publishAiContext({
      view: { object, objectLabel: title, viewId: view.id, name: view.name, filter: state.filter, sort: sorts, search: q || undefined, count: total },
      selection: selection.size ? { object, objectLabel: title, ids: [...selection] } : undefined,
    });
  }, [object, title, ctxKey]);
  useEffect(
    () =>
      registerFilterApplier({
        object,
        apply: (f) => {
          const prev = filterNow.current ?? {};
          setUrlFilterRef.current(f);
          return () => setUrlFilterRef.current(prev);
        },
      }),
    [object],
  );
  const loadError = meta.error ?? views.error ?? records.error;
  const cols = state ? visibleFields(state, fields) : [];
  const objectIcon = meta.data?.icon ? getIcon(meta.data.icon) : undefined;
  const setTarget = fields.find((f) => f.apiName === setField);

  const searchHint = PEOPLE_OBJECTS.has(object) ? t('searchPlaceholderPeople') : t('searchPlaceholderObject', { object: title.toLowerCase() });
  const createLabel = actionsT('create', { object: singular.toLowerCase() });

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
    <div onClickCapture={newTab} onAuxClickCapture={newTab} className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-hidden px-8 leading-[normal] pt-6 pb-8 max-sm:gap-3 max-sm:px-4 max-sm:pt-4 max-sm:pb-4">
      <BreadcrumbSlot><Breadcrumb items={[{ label: title }, ...(view && !trash ? [{ label: view.name }] : [])]} navLabel={t('breadcrumb')} /></BreadcrumbSlot>
      <header className="flex shrink-0 flex-wrap items-end gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">{trash ? t('trashHeading', { object: title }) : title}</h1>
            {deals && view && state && !trash && !loadError ? (
              <PipelineChip filter={state.filter} onChange={setUrlFilter} />
            ) : view && state && !trash && !loadError && (
              <ViewSwitcher object={object} objectId={meta.data!.id} views={list} currentId={view.id} fields={fields} canShare onSelect={selectView} openCreate={search.get('newView') === '1'} dirty={dirty} seed={{ filter: state.filter, sorts: state.sorts, groupBy: state.groupBy }} />
            )}
            {meta.data && !loadError && (deals ? <span className="sr-only" data-testid="header-count">{total}</span> : <span className="text-lg font-medium text-slate tabular-nums" data-testid="header-count">{total}</span>)}
            {dirty && !trash && (
              <span className="inline-flex items-center gap-3 text-[13px] whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5 text-fg-muted"><span aria-hidden className="size-1.5 rounded-full bg-champagne" />{t('unsaved')}</span>
                <button type="button" className="font-semibold text-jade-text hover:underline disabled:opacity-50" onClick={save} disabled={mutations.update.isPending}>{t('saveView')}</button>
                <button type="button" className="text-fg-muted hover:text-ink" onClick={() => { setStateRaw(initialState(view!, fields, null)); router.replace(pathname, { scroll: false }); }}>{t('reset')}</button>
              </span>
            )}
          </div>
          {trash && <p className="m-0 text-base text-fg-muted">{t('trashSub')}</p>}
          {deals && !trash && !loadError && state && <DealSummary totals={columnTotals.data} stages={stageInfos} fx={showUsd && fx.data ? { rate: fx.data.rate, source: fx.data.source, date: fx.data.date } : null} showUsd={showUsd} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {trash ? (
            <Button variant="secondary" leftIcon={<ArrowLeft size={14} />} onClick={() => setTrash(false)}>{t('backTo', { object: title })}</Button>
          ) : (
            view && state && (
              <>
                <ViewTypeSwitch object={object} objectId={meta.data!.id} views={list} currentId={view.id} fields={fields} canShare onSelect={selectView} labels={deals ? { KANBAN: t('board'), TABLE: t('list') } : undefined} order={deals ? ['KANBAN', 'TABLE'] : undefined} />
                {deals && <UsdSwitch on={showUsd} onChange={setShowUsd} />}
                {!deals && ((has('IMPORT_CSV') && can(object, 'create')) || has('EXPORT_CSV')) ? (
                  <DropdownMenu
                    align="end"
                    trigger={<button type="button" className={idxBtn}><DownloadIcon size={16} strokeWidth={2} aria-hidden className="shrink-0" />{t('importExport')}</button>}
                    items={[
                      ...(has('IMPORT_CSV') && can(object, 'create') ? [{ label: actionsT('import'), icon: <UploadIcon size={14} aria-hidden />, onSelect: () => router.push(`/${tenant}/objects/${object}/import`) }] : []),
                      ...(has('EXPORT_CSV') ? [{ label: selectedCount ? actionsT('exportSelection', { count: selectedCount }) : actionsT('exportView'), icon: <DownloadIcon size={14} aria-hidden />, onSelect: () => setExporting(true) }] : []),
                    ]}
                  />
                ) : null}
                {canCreate && (
                  <button type="button" className={idxPrimary} onClick={() => setCreating(true)} title={actionsT('createShortcut')}>
                    <PlusIcon size={16} strokeWidth={2} aria-hidden className="shrink-0" />{createLabel}
                  </button>
                )}
              </>
            )
          )}
        </div>
      </header>

      {loadError ? (
        <div className="p-4"><Banner tone="danger" title={t('loadError')}>{loadError.message}</Banner></div>
      ) : !meta.data || !view || !state ? (
        meta.data === null ? <EmptyState title={t('unknownObject', { object })} /> : <div className="flex flex-col gap-2 p-4" aria-busy>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
      ) : (
        <>
          <div className="shrink-0">
            <FilterBar
              object={object} fields={fields} value={state.filter} onChange={setUrlFilter}
              leading={deals ? <OwnerRow field={fields.find((f) => f.apiName === 'ownerId')} filter={state.filter} onChange={setUrlFilter} /> : <SearchBox value={q} onChange={setQ} placeholder={searchHint} />}
              hiddenPaths={deals ? ['pipelineId', 'ownerId'] : undefined}
              trailing={
                <>
                  {deals && <span className="text-[13px] text-slate tabular-nums" data-testid="deals-count">{t('dealsCount', { shown: total, total: allDeals.data ?? total })}</span>}
                  {deals && <SearchBox collapsed value={q} onChange={setQ} placeholder={searchHint} />}
                  {view.type === 'TABLE' || view.type === 'LIST' ? <SortMenu fields={fields} state={state} setState={setState} /> : null}
                  <ViewSettingsMenu type={view.type} fields={fields} state={state} setState={setState} />
                  {view.type === 'TABLE' && <FieldsMenu iconOnly={deals} fields={fields} state={state} setState={setState} />}
                  <ObjectOptionsMenu
                    object={object} tenant={tenant} view={view} fields={fields} state={state} setState={setState} trash={trash} onToggleTrash={() => setTrash(!trash)}
                    selected={selectedCount} onImport={() => router.push(`/${tenant}/objects/${object}/import`)} onExport={() => setExporting(true)} onCreateForm={canCreate ? () => openForm() : undefined}
                  />
                </>
              }
            />
          </div>

          {selectedCount > 0 && <SelectionBar
            count={selectedCount} actions={tagAction ? [...recordActions.actions, tagAction] : recordActions.actions} onClear={clearSelection}
            selectAllCount={!trash && !allMatching && total > selection.size && records.data ? total : undefined} onSelectAll={() => setAllMatching(true)}
          />}
          {creating && view.type !== 'KANBAN' && (
            <InlineNewRow
              object={object} singular={singular} titleField={titleField} onClose={() => setCreating(false)} onNeedsForm={openForm}
            />
          )}

          {records.isPending ? (
            <div className="flex flex-col gap-2 p-4" aria-busy>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          ) : !trash && view.type === 'KANBAN' ? (
            <KanbanView
              object={object} gates={gates} usdRate={usdRate}
              fields={fields} settings={state.settings} rows={rows} titleField={titleField} cardFields={cols.map((c) => c.field).filter((f) => f.id !== titleField?.id).slice(0, 3)}
              hidden={state.groupBy[0]?.hidden} onOpenRecord={open} onEndReached={onEnd} totals={columnTotals.data}
              canCreate={canCreate} autoCompose={creating} onComposeClose={() => setCreating(false)} onCreateCard={createCard}
              onMove={moveCard}
              inlineSlot={gate && gate.value ? { column: gate.value, node: gatePanel(true) } : null}
            />
          ) : !trash && view.type === 'CALENDAR' ? (
            <CalendarView
              fields={fields} settings={state.settings} rows={rows} titleField={titleField} anchor={anchor} onAnchorChange={setAnchor}
              onLayoutChange={(l) => setState((s) => ({ ...s, settings: { ...s.settings, calendarLayout: l } }))}
              onReschedule={editPatch} onOpenRecord={open} weekStartsOn={fmtNow.weekStartsOn}
            />
          ) : !trash && view.type === 'MAP' ? (
            <MapView fields={fields} settings={state.settings} rows={rows} titleField={titleField} onOpenRecord={open} />
          ) : !trash && (view.type === 'LIST' || (narrow && view.type === 'TABLE')) ? (
            <ListView
              rows={rows} titleField={titleField} subFields={cols.map((c) => c.field).filter((f) => f.id !== titleField?.id)} selection={selection}
              onToggle={(id, on) => setSelection((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })} onOpenRecord={open} onEndReached={onEnd}
            />
          ) : (
            <section className="flex min-h-0 flex-col overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)]">
              <RowContextMenu
                enabled={!state.groupBy.length} rowIds={pageRows.map((r) => r.id)} selection={selection} items={recordActions.menuItems}
                onSelectOnly={(id) => { setSelection(new Set([id])); setAllMatching(false); }} onOpen={(id) => open({ id })} onOpenFull={(id) => router.push(recordHref(id))}
              >
                <TableView
                  object={object} titleIcon={objectIcon}
                  ariaLabel={title} fields={fields} state={state} setState={setState} rows={pageRows} loading={records.isFetchingNextPage}
                  selection={selection} onSelectionChange={(s) => { setSelection(s); setAllMatching(false); }} onOpenRecord={open} onPatch={trash ? noPatch : editPatch} onCreate={canCreate ? () => setCreating(true) : undefined}
                  empty={trash ? <EmptyState align="center" icon={<NoResultsIcon size={22} aria-hidden />} title={t('trashEmpty')} /> : isEmptyFilter(queryFilter) ? (
                    <EmptyState align="center" icon={<EmptyLedger />} title={t('emptyObject', { object: title })} description={t('emptyObjectHint', { object: title.toLowerCase() })} action={canCreate ? <div className="flex gap-2"><Button onClick={() => setCreating(true)}>{t('addRecord')}</Button><Button variant="secondary" onClick={() => router.push(`/${tenant}/objects/${object}/import`)}>{t('importCsv')}</Button></div> : undefined} />
                  ) : (
                    <EmptyState align="center" icon={<NoResultsIcon size={22} aria-hidden />} title={t('noMatchesObject', { object: title.toLowerCase() })} description={t('noMatchesHint')} action={<Button variant="secondary" onClick={() => { setQ(''); setUrlFilter({}); }}>{t('clearFilters')}</Button>} />
                  )}
                  renderFooter={(f, op) => <FooterAggregate object={object} filter={queryFilter} field={f} op={op} />}
                />
              </RowContextMenu>
              <PaginationFooter page={page} size={pageSize} total={total} onPage={setPage} onSize={changePageSize} />
            </section>
          )}

          {!showsTable && view.type !== 'KANBAN' && (
            <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate">
              <span data-testid="row-count">{t('rowCount', { loaded: rows.length, total })}</span>
            </footer>
          )}
        </>
      )}

      {gate && !(view?.type === 'KANBAN' && !trash && gate.value) && gatePanel(false)}
      {recordActions.dialogs}
      {taggable && everTagged && <BulkTagsDialog open={tagging} onOpenChange={setTagging} object={object as (typeof TAGGABLE)[number]} ids={[...selection]} onDone={clearSelection} />}
      {everExported && <ExportDialog open={exporting} onOpenChange={setExporting} object={object} viewId={view?.id} filter={selection.size ? undefined : queryFilter} sort={state?.sorts} columns={state ? cols.map((c) => c.field.apiName) : undefined} ids={selection.size && !allMatching ? [...selection] : undefined} />}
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
    {splitId && openRecordsIn === 'split' && !trash && (
      <aside aria-label={t('splitPane')} className="relative flex min-h-0 w-[min(48%,720px)] shrink-0 flex-col overflow-y-auto border-l border-divider bg-surface max-md:fixed max-md:inset-0 max-md:z-dialog max-md:w-auto">
        <button type="button" aria-label={t('closeSplit')} title={t('closeSplit')} onClick={() => setSplitId(null)} className="absolute right-3 top-3 z-10 grid size-8 place-items-center rounded-lg text-slate-strong hover:bg-seg-track"><CloseIcon size={16} aria-hidden /></button>
        <RecordPage key={splitId} object={object} id={splitId} />
      </aside>
    )}
    </div>
  );
}

