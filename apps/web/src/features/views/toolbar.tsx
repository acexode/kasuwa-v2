'use client';

import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { useShortcut } from '@/shell/shortcuts';
import { Button, Checkbox, Field, IconButton, Input, Popover, Select, AdminIcon, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronUpIcon, CloseIcon, SearchIcon, SortIcon, TableIcon } from '@kasuwa/ui';
import type { FieldMetadata } from '@/lib/contracts';
import { gridFields, moveField, setFieldProp, type ViewState } from './view-state';
import type { ViewType } from './model';

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations('views');
  const ref = useRef<HTMLInputElement>(null);
  useShortcut('/', () => ref.current?.focus(), { description: t('searchInView'), scope: 'global', allowInInput: false, preventDefault: true });
  return (
    <label className="flex h-[30px] w-[210px] items-center gap-2 rounded-[8px] px-2.5 text-md text-fg-muted shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
      <SearchIcon size={14} aria-hidden className="shrink-0" />
      <input ref={ref} type="search" aria-label={t('searchInView')} placeholder={t('searchInView')} value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-fg-muted [&::-webkit-search-cancel-button]:hidden" />
      <span aria-hidden className="font-mono text-[11px]">/</span>
    </label>
  );
}

type StateProps = { fields: FieldMetadata[]; state: ViewState; setState: (fn: (s: ViewState) => ViewState) => void };

/** Show / hide / reorder the view's columns. Used by the toolbar popover and the "⋯" menu's fields dialog. */
export function FieldsList({ fields, state, setState }: StateProps) {
  const t = useTranslations('views');
  const byId = new Map(gridFields(fields).map((f) => [f.id, f]));
  return (
    <ul className="max-h-80 w-full min-w-64 overflow-auto" aria-label={t('fields')}>
      {state.fields.filter((f) => byId.has(f.fieldId)).map((vf) => {
        const f = byId.get(vf.fieldId)!;
        return (
          <li key={vf.fieldId} className="flex items-center gap-1 px-1 py-0.5">
            <Checkbox aria-label={t('showField', { field: f.label })} checked={vf.isVisible} onCheckedChange={(c) => setState((s) => ({ ...s, fields: setFieldProp(s.fields, vf.fieldId, { isVisible: c === true }) }))} />
            <span className="min-w-0 flex-1 truncate text-base">{f.label}</span>
            <IconButton label={t('moveUp', { field: f.label })} size="sm" variant="ghost" onClick={() => setState((s) => ({ ...s, fields: moveField(s.fields, vf.fieldId, -1) }))} icon={<ChevronUpIcon size={14} />} />
            <IconButton label={t('moveDown', { field: f.label })} size="sm" variant="ghost" onClick={() => setState((s) => ({ ...s, fields: moveField(s.fields, vf.fieldId, 1) }))} icon={<ChevronDownIcon size={14} />} />
          </li>
        );
      })}
    </ul>
  );
}

export function FieldsMenu(props: StateProps) {
  const t = useTranslations('views');
  return (
    <Popover trigger={<Button size="sm" variant="ghost" leftIcon={<TableIcon size={14} />} className={toolbarBtn}>{t('fields')}</Button>}>
      <div className="w-64"><FieldsList {...props} /></div>
    </Popover>
  );
}

/** Toolbar buttons are 30px quiet text (record-index 000). */
const toolbarBtn = '!h-[30px] !gap-1.5 !px-2 !text-md font-normal text-fg-muted';

export function SortMenu({ fields, state, setState }: { fields: FieldMetadata[]; state: ViewState; setState: (fn: (s: ViewState) => ViewState) => void }) {
  const t = useTranslations('views');
  const sortable = gridFields(fields).filter((f) => !['MULTI_SELECT', 'ARRAY', 'ADDRESS', 'LINKS'].includes(f.type));
  const opts = sortable.map((f) => ({ value: f.apiName, label: f.label }));
  const sorts = state.sorts;
  return (
    <Popover trigger={
      <Button size="sm" variant="ghost" leftIcon={<SortIcon size={14} />} className={toolbarBtn}>
        {t('sort')}
        {sorts[0] && <span className="font-medium text-ink">{opts.find((o) => o.value === sorts[0]!.field)?.label ?? sorts[0].field} {sorts[0].dir === 'asc' ? '↑' : '↓'}{sorts.length > 1 ? ` +${sorts.length - 1}` : ''}</span>}
      </Button>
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
  const grouped = type === 'TABLE' || type === 'LIST';
  const groupLabel = groupable.find((g) => g.value === state.groupBy[0]?.field)?.label ?? t('none');
  return (
    <Popover trigger={
      <Button size="sm" variant="ghost" leftIcon={<AdminIcon size={14} />} className={toolbarBtn}>
        {grouped ? t('group') : t('settings')}
        {grouped && <span className="font-medium text-ink">{groupLabel}</span>}
      </Button>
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
