'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useShortcut } from '@/shell/shortcuts';
import { Button, Checkbox, Field, IconButton, Popover, Select, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronUpIcon, CloseIcon, DragHandleIcon, GroupIcon, SearchIcon, SortIcon, TableIcon } from '@kasuwa/ui';
import { idxBtn } from './index-ui';
import type { FieldMetadata } from '@/lib/contracts';
import { gridFields, moveField, setFieldProp, type ViewState } from './view-state';
import type { ViewType } from './model';
import { withWipLimit } from './kanban-math';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';

export function SearchBox({ value, onChange, placeholder, collapsed }: { value: string; onChange: (v: string) => void; placeholder?: string; collapsed?: boolean }) {
  const t = useTranslations('views');
  const ref = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  // Deals draw no search box: it folds into a quiet icon that opens on click or "/".
  const shown = !collapsed || open || value !== '';
  const openIt = () => { setOpen(true); setTimeout(() => ref.current?.focus(), 0); };
  useShortcut('/', openIt, { description: t('searchInView'), scope: 'global', allowInInput: false, preventDefault: true });
  if (!shown) {
    return <button type="button" aria-label={t('searchInView')} title={t('searchInView')} className={quietBtn} onClick={openIt}><SearchIcon size={16} strokeWidth={2} aria-hidden /></button>;
  }
  return (
    <label className="flex h-8 w-[284px] max-w-full items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
      <SearchIcon size={14} strokeWidth={2} aria-hidden className="shrink-0" />
      <input ref={ref} type="search" onBlur={() => { if (collapsed && !value) setOpen(false); }} aria-label={t('searchInView')} placeholder={placeholder ?? t('searchInView')} value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
    </label>
  );
}

type StateProps = { fields: FieldMetadata[]; state: ViewState; setState: (fn: (s: ViewState) => ViewState) => void };

/** Show / hide / reorder the view's columns. Used by the toolbar popover and the "⋯" menu's fields dialog. */
export function FieldsList({ fields, state, setState }: StateProps) {
  const t = useTranslations('views');
  const byId = new Map(gridFields(fields).map((f) => [f.id, f]));
  return (
    <div className="flex w-full min-w-64 flex-col">
      <span className="px-2 pt-2 pb-1 text-sm font-semibold tracking-[0.06em] text-slate uppercase">{t('showColumns')}</span>
      <ul className="max-h-80 w-full overflow-auto" aria-label={t('fields')}>
        {state.fields.filter((f) => byId.has(f.fieldId)).map((vf) => {
          const f = byId.get(vf.fieldId)!;
          return (
            <li key={vf.fieldId} className="group/col flex h-9 items-center gap-2 rounded-[8px] px-2 text-base hover:bg-surface-hover">
              <DragHandleIcon size={14} strokeWidth={2} aria-hidden className="shrink-0 text-text-disabled" />
              <Checkbox look="table" aria-label={t('showField', { field: f.label })} checked={vf.isVisible} onCheckedChange={(c) => setState((s) => ({ ...s, fields: setFieldProp(s.fields, vf.fieldId, { isVisible: c === true }) }))} />
              <span className="min-w-0 flex-1 truncate">{f.label}</span>
              <span className="flex opacity-0 group-hover/col:opacity-100 group-focus-within/col:opacity-100">
                <IconButton label={t('moveUp', { field: f.label })} size="sm" variant="ghost" onClick={() => setState((s) => ({ ...s, fields: moveField(s.fields, vf.fieldId, -1) }))} icon={<ChevronUpIcon size={14} />} />
                <IconButton label={t('moveDown', { field: f.label })} size="sm" variant="ghost" onClick={() => setState((s) => ({ ...s, fields: moveField(s.fields, vf.fieldId, 1) }))} icon={<ChevronDownIcon size={14} />} />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function FieldsMenu({ iconOnly, ...props }: StateProps & { iconOnly?: boolean }) {
  const t = useTranslations('views');
  return (
    <Popover align="end" className="w-[280px]" trigger={iconOnly
      ? <button type="button" aria-label={t('columns')} title={t('columns')} className={quietBtn}><TableIcon size={16} strokeWidth={2} aria-hidden /></button>
      : <button type="button" className={idxBtn}><TableIcon size={16} strokeWidth={2} aria-hidden className="shrink-0" />{t('columns')}</button>}>
      <FieldsList {...props} />
    </Popover>
  );
}

/** Sort and Group are not drawn in the record-index design, so they stay as quiet 32px icon buttons beside Columns. */
const quietBtn = 'relative flex size-8 shrink-0 items-center justify-center rounded-[10px] text-slate-strong outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus data-[state=open]:bg-surface-hover';
const activeDot = <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-jade" />;

export function SortMenu({ fields, state, setState }: { fields: FieldMetadata[]; state: ViewState; setState: (fn: (s: ViewState) => ViewState) => void }) {
  const t = useTranslations('views');
  const sortable = gridFields(fields).filter((f) => !['MULTI_SELECT', 'ARRAY', 'ADDRESS', 'LINKS'].includes(f.type));
  const opts = sortable.map((f) => ({ value: f.apiName, label: f.label }));
  const sorts = state.sorts;
  return (
    <Popover align="end" trigger={
      <button type="button" aria-label={sorts[0] ? `${t('sort')}: ${opts.find((o) => o.value === sorts[0]!.field)?.label ?? sorts[0].field}` : t('sort')} title={t('sort')} className={quietBtn}>
        <SortIcon size={16} strokeWidth={2} aria-hidden />
        {sorts.length > 0 && activeDot}
      </button>
    }>
      <div className="flex w-72 flex-col gap-2">
        {sorts.map((s, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <Select aria-label={t('sortField')} value={s.field} options={opts} onValueChange={(field) => setState((st) => ({ ...st, sorts: st.sorts.map((x, j) => (j === i ? { ...x, field } : x)) }))} />
            <IconButton label={s.dir === 'asc' ? t('ascending') : t('descending')} size="sm" variant="ghost" onClick={() => setState((st) => ({ ...st, sorts: st.sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 'asc' ? 'desc' : 'asc' } : x)) }))} icon={s.dir === 'asc' ? <ArrowUpIcon size={14} /> : <ArrowDownIcon size={14} />} />
            <IconButton label={t('removeSort')} size="sm" variant="ghost" onClick={() => setState((st) => ({ ...st, sorts: st.sorts.filter((_, j) => j !== i) }))} icon={<CloseIcon size={14} />} />
          </div>
        ))}
        {sorts.length < 3 && opts[0] && (
          <Button size="sm" variant="secondary" onClick={() => setState((st) => ({ ...st, sorts: [...st.sorts, { field: opts.find((o) => !st.sorts.some((x) => x.field === o.value))?.value ?? opts[0]!.value, dir: 'asc' }] }))}>{t('addSort')}</Button>
        )}
      </div>
    </Popover>
  );
}

/** Per-type view settings: table/list grouping, kanban column field, calendar date fields and compact mode. */
export function ViewSettingsMenu({ type, fields, state, setState }: { type: ViewType; fields: FieldMetadata[]; state: ViewState; setState: (fn: (s: ViewState) => ViewState) => void }) {
  const t = useTranslations('views');
  const selects = fields.filter((f) => f.type === 'SELECT' && f.isActive).map((f) => ({ value: f.apiName, label: f.label }));
  const dates = fields.filter((f) => (f.type === 'DATE' || f.type === 'DATE_TIME') && f.isActive).map((f) => ({ value: f.apiName, label: f.label }));
  const groupable = fields.filter((f) => f.isActive && ['SELECT', 'TEXT', 'BOOLEAN', 'RELATION', 'RATING', 'NUMBER'].includes(f.type)).map((f) => ({ value: f.apiName, label: f.label }));
  const set = (patch: Record<string, unknown>) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  const none = '__none__';
  const wipOn = useLabFlag('kanban-wip-limits');
  const columns = fields.find((f) => f.apiName === state.settings.kanbanField)?.options ?? [];
  const grouped = type === 'TABLE' || type === 'LIST';
  const groupLabel = groupable.find((g) => g.value === state.groupBy[0]?.field)?.label ?? t('none');
  return (
    <Popover align="end" trigger={
      <button type="button" aria-label={grouped ? `${t('group')}: ${groupLabel}` : t('settings')} title={grouped ? t('group') : t('settings')} className={quietBtn}>
        <GroupIcon size={16} strokeWidth={2} aria-hidden />
        {grouped && state.groupBy[0] && activeDot}
      </button>
    }>
      <div className="flex w-72 flex-col gap-3">
        {(type === 'TABLE' || type === 'LIST') && (
          <>
            <Field label={t('groupBy')}>{(id) => (<Select id={id}
                value={state.groupBy[0]?.field ?? none}
                onValueChange={(v) => setState((s) => ({ ...s, groupBy: v === none ? [] : [{ field: v }] }))}
                options={[{ value: none, label: t('noGrouping') }, ...groupable]}
              />)}</Field>
            {state.groupBy[0] && <Checkbox label={t('hideEmptyGroups')} checked={!!state.settings.hideEmptyGroups} onCheckedChange={(c) => set({ hideEmptyGroups: c === true })} />}
          </>
        )}
        {type === 'KANBAN' && (
          <>
            <Field label={t('kanbanField')}>{(id) => (<Select id={id} value={state.settings.kanbanField} options={selects} onValueChange={(v) => set({ kanbanField: v })} placeholder={t('choose')} />)}</Field>
            <Field label={t('columnTotal')}>{(id) => (<Select id={id}
                value={state.settings.kanbanAggregate?.field ?? none}
                onValueChange={(v) => set({ kanbanAggregate: v === none ? undefined : { op: 'sum', field: v } })}
                options={[{ value: none, label: t('noTotal') }, ...fields.filter((f) => ['NUMBER', 'NUMERIC', 'CURRENCY'].includes(f.type)).map((f) => ({ value: f.apiName, label: `${t('sumOf')} ${f.label}` }))]}
              />)}</Field>
            <Checkbox label={t('hideEmptyGroups')} checked={!!state.settings.hideEmptyGroups} onCheckedChange={(c) => set({ hideEmptyGroups: c === true })} />
            {wipOn && columns.length > 0 && (
              <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                <legend className="mb-1 p-0 text-[13px] font-medium">{t('wipTitle')}</legend>
                <span className="text-[12px] text-slate">{t('wipHint')}</span>
                {columns.map((o) => (
                  <label key={o.value} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    <input
                      type="number" min={1} inputMode="numeric" aria-label={t('wipFor', { column: o.label })} placeholder={t('wipNone')}
                      value={state.settings.kanbanWipLimits?.[o.value] ?? ''}
                      onChange={(e) => set({ kanbanWipLimits: withWipLimit(state.settings.kanbanWipLimits, o.value, e.target.value) })}
                      className="h-8 w-20 rounded-nav bg-surface px-2 text-right text-[13px] tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-visible:shadow-[inset_0_0_0_2px_var(--k-focus)] focus-visible:outline-none"
                    />
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}
        {type === 'CALENDAR' && (
          <>
            <Field label={t('calendarStart')}>{(id) => (<Select id={id} value={state.settings.calendarStartField} options={dates} onValueChange={(v) => set({ calendarStartField: v })} placeholder={t('choose')} />)}</Field>
            <Field label={t('calendarEnd')}>{(id) => (<Select id={id} value={state.settings.calendarEndField ?? none} options={[{ value: none, label: t('none') }, ...dates]} onValueChange={(v) => set({ calendarEndField: v === none ? undefined : v })} />)}</Field>
          </>
        )}
        <Field label={t('titleField')}>{(id) => (<Select id={id} value={state.settings.titleField ?? none} options={[{ value: none, label: t('auto') }, ...fields.filter((f) => f.type === 'TEXT' || f.type === 'FULL_NAME').map((f) => ({ value: f.apiName, label: f.label }))]} onValueChange={(v) => set({ titleField: v === none ? undefined : v })} />)}</Field>
      </div>
    </Popover>
  );
}
