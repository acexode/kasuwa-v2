'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button, DatePicker, Dialog, IconButton, Input, MultiSelect, NumberInput, Popover, Select, CloseIcon, FilterIcon, PlusIcon, TrashIcon } from '@kasuwa/ui';
import type { FieldMetadata, FieldType, FilterOp } from '@/lib/contracts';
import type { Filter } from '@/lib/contracts';
import {
  countConditions, defaultValueFor, fromFilter, isComplete, newId, NO_VALUE_OPS, operatorsFor, subfieldsOf, toFilter, type Condition, type Group, type Node,
  type RelativeValue,
} from './model';

export type FilterField = { path: string; label: string; type: FieldType; options?: FieldMetadata['options'] };

const SKIP: FieldType[] = ['FILES', 'RICH_TEXT', 'RAW_JSON', 'POSITION', 'FORMULA', 'MORPH_RELATION'];

/** Flattens metadata into filterable paths; composite fields expose their sub-fields (`name.firstName`). */
export function filterableFields(fields: FieldMetadata[]): FilterField[] {
  const out: FilterField[] = [];
  for (const f of fields) {
    if (!f.isActive || SKIP.includes(f.type)) continue;
    const subs = subfieldsOf(f.type);
    if (subs) for (const s of subs) out.push({ path: `${f.apiName}.${s.path}`, label: subs.length > 1 ? `${f.label} › ${s.label}` : f.label, type: s.type });
    else out.push({ path: f.apiName, label: f.label, type: f.type, options: f.options });
  }
  return out;
}

const UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const;

function ValueInput({ field, cond, onChange }: { field: FilterField; cond: Condition; onChange: (v: unknown) => void }) {
  const t = useTranslations('filter');
  const { op, value } = cond;
  if (NO_VALUE_OPS.has(op)) return null;
  const minor = field.path.endsWith('.amountMinor');
  const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : minor ? Number(v) / 100 : Number(v));
  const emit = (n: number | null) => (n === null ? '' : minor ? Math.round(n * 100) : n);

  if (op === 'relative') {
    const r = value as RelativeValue;
    return (
      <div className="flex items-center gap-1.5">
        <Select aria-label={t('direction')} value={r.direction} onValueChange={(d) => onChange({ ...r, direction: d })} options={['past', 'next', 'this'].map((d) => ({ value: d, label: t(`relative.${d}`) }))} />
        {r.direction !== 'this' && <NumberInput aria-label={t('amount')} className="w-16" min={1} value={r.amount ?? 1} onValueChange={(n) => onChange({ ...r, amount: n ?? 1 })} />}
        <Select aria-label={t('unit')} value={r.unit} onValueChange={(u) => onChange({ ...r, unit: u })} options={UNITS.map((u) => ({ value: u, label: t(`unit.${u}`) }))} />
      </div>
    );
  }
  if (field.type === 'BOOLEAN') {
    return <Select aria-label={t('value')} value={String(value)} onValueChange={(v) => onChange(v === 'true')} options={[{ value: 'true', label: t('yes') }, { value: 'false', label: t('no') }]} />;
  }
  if (field.type === 'SELECT' && (op === 'in' || op === 'nin')) {
    return <MultiSelect aria-label={t('value')} value={(value as string[]) ?? []} onValueChange={onChange} options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))} className="min-w-48" />;
  }
  if (op === 'in' || op === 'nin') {
    return <Input aria-label={t('value')} placeholder={t('commaSeparated')} value={((value as string[]) ?? []).join(', ')} onChange={(e) => onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} />;
  }
  const isDate = field.type === 'DATE' || field.type === 'DATE_TIME';
  const isNum = ['NUMBER', 'NUMERIC', 'RATING', 'CURRENCY'].includes(field.type) || minor;
  if (op === 'between') {
    const [a, b] = (Array.isArray(value) ? value : ['', '']) as unknown[];
    return isDate ? (
      <div className="flex items-center gap-1.5">
        <DatePicker value={(a as string) || null} onValueChange={(v) => onChange([v ?? '', b])} />
        <span className="text-fg-muted">–</span>
        <DatePicker value={(b as string) || null} onValueChange={(v) => onChange([a, v ?? ''])} />
      </div>
    ) : (
      <div className="flex items-center gap-1.5">
        <NumberInput aria-label={t('from')} className="w-24" value={num(a)} onValueChange={(n) => onChange([emit(n), b])} />
        <span className="text-fg-muted">–</span>
        <NumberInput aria-label={t('to')} className="w-24" value={num(b)} onValueChange={(n) => onChange([a, emit(n)])} />
      </div>
    );
  }
  if (isDate) return <DatePicker value={(value as string) || null} onValueChange={(v) => onChange(v ?? '')} />;
  if (isNum) return <NumberInput aria-label={t('value')} className="w-32" value={num(value)} onValueChange={(n) => onChange(emit(n))} />;
  return <Input aria-label={t('value')} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
}

export function ConditionEditor({ fields, cond, onChange }: { fields: FilterField[]; cond: Condition; onChange: (c: Condition) => void }) {
  const t = useTranslations('filter');
  const field = fields.find((f) => f.path === cond.field) ?? fields[0];
  if (!field) return null;
  const ops = operatorsFor(field.type);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Select
        aria-label={t('field')}
        value={field.path}
        onValueChange={(path) => {
          const nf = fields.find((f) => f.path === path)!;
          const nops = operatorsFor(nf.type);
          const op = nops.includes(cond.op) ? cond.op : nops[0]!;
          onChange({ ...cond, field: path, op, value: op === cond.op && nops.includes(cond.op) && nf.type === field.type ? cond.value : defaultValueFor(nf.type, op) });
        }}
        options={fields.map((f) => ({ value: f.path, label: f.label }))}
      />
      <Select
        aria-label={t('operator')}
        value={cond.op}
        onValueChange={(op) => onChange({ ...cond, op: op as FilterOp, value: defaultValueFor(field.type, op as FilterOp) })}
        options={ops.map((o) => ({ value: o, label: t(`op.${o}`) }))}
      />
      <ValueInput field={field} cond={cond} onChange={(value) => onChange({ ...cond, value })} />
    </div>
  );
}

function describeParts(c: Condition, fields: FilterField[], t: ReturnType<typeof useTranslations>): { label: string; op: string; value: string } {
  const f = fields.find((x) => x.path === c.field);
  const label = f?.label ?? c.field;
  const op = t(`op.${c.op}`);
  if (NO_VALUE_OPS.has(c.op)) return { label, op, value: '' };
  let v: string;
  if (c.op === 'relative') {
    const r = c.value as RelativeValue;
    v = r.direction === 'this' ? `${t('relative.this')} ${t(`unit.${r.unit}`)}` : `${t(`relative.${r.direction}`)} ${r.amount ?? 1} ${t(`unit.${r.unit}`)}`;
  } else if (Array.isArray(c.value)) {
    v = c.value.map((x) => f?.options?.find((o) => o.value === x)?.label ?? String(x)).join(c.op === 'between' ? ' – ' : ', ');
  } else v = f?.options?.find((o) => o.value === c.value)?.label ?? String(c.value);
  return { label, op, value: v };
}

/** record-index 002: "Stage  is any of  Negotiation, Proposal  ×" as one bordered 30px chip. */
const filterChip = 'inline-flex h-[30px] items-stretch rounded-[8px] border border-ring-control bg-surface text-md whitespace-nowrap';

// ---------------------------------------------------------------------------------------------
// Recursive nested AND/OR editor
// ---------------------------------------------------------------------------------------------

function GroupEditor({ fields, group, onChange, onRemove, depth }: { fields: FilterField[]; group: Group; onChange: (g: Group) => void; onRemove?: () => void; depth: number }) {
  const t = useTranslations('filter');
  const setChild = (i: number, n: Node | null) => onChange({ ...group, children: n ? group.children.map((c, j) => (j === i ? n : c)) : group.children.filter((_, j) => j !== i) });
  const firstField = fields[0];
  const addCond = () => firstField && onChange({ ...group, children: [...group.children, { kind: 'cond', id: newId(), field: firstField.path, op: operatorsFor(firstField.type)[0]!, value: defaultValueFor(firstField.type, operatorsFor(firstField.type)[0]!) }] });
  const addGroup = () => onChange({ ...group, children: [...group.children, { kind: 'group', id: newId(), op: group.op === 'and' ? 'or' : 'and', children: [] }] });
  return (
    <div className={depth ? 'rounded-md border border-border bg-surface-muted/40 p-2' : ''} role="group" aria-label={t(group.op === 'and' ? 'matchAll' : 'matchAny')}>
      <div className="mb-2 flex items-center gap-2">
        <Select aria-label={t('combinator')} value={group.op} onValueChange={(op) => onChange({ ...group, op: op as 'and' | 'or' })} options={[{ value: 'and', label: t('matchAll') }, { value: 'or', label: t('matchAny') }]} />
        {onRemove && <IconButton label={t('removeGroup')} variant="ghost" size="sm" onClick={onRemove} icon={<TrashIcon size={14} />} />}
      </div>
      <ul className="flex flex-col gap-2">
        {group.children.map((c, i) => (
          <li key={c.id} className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              {c.kind === 'cond' ? (
                <ConditionEditor fields={fields} cond={c} onChange={(n) => setChild(i, n)} />
              ) : (
                <GroupEditor fields={fields} group={c} depth={depth + 1} onChange={(n) => setChild(i, n)} onRemove={() => setChild(i, null)} />
              )}
            </div>
            {c.kind === 'cond' && <IconButton label={t('removeRule')} variant="ghost" size="sm" onClick={() => setChild(i, null)} icon={<CloseIcon size={14} />} />}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="ghost" leftIcon={<PlusIcon size={14} />} onClick={addCond}>{t('addRule')}</Button>
        {depth < 3 && <Button size="sm" variant="ghost" leftIcon={<PlusIcon size={14} />} onClick={addGroup}>{t('addGroup')}</Button>}
      </div>
    </div>
  );
}

export function FilterTreeEditor({ fields, value, onChange }: { fields: FilterField[]; value: Group; onChange: (g: Group) => void }) {
  return <GroupEditor fields={fields} group={value} onChange={onChange} depth={0} />;
}

// ---------------------------------------------------------------------------------------------
// Filter bar: simple chips + advanced dialog
// ---------------------------------------------------------------------------------------------

/** A filter is "flat" when it is just AND-ed conditions: those get one chip each. Anything else shows as one advanced chip. */
export function flatConditions(f: Filter | undefined | null): Condition[] | null {
  const root = fromFilter(f);
  return root.children.every((c) => c.kind === 'cond') ? (root.children as Condition[]) : null;
}

export function FilterBar({ fields, value, onChange }: { fields: FieldMetadata[]; value: Filter; onChange: (f: Filter) => void }) {
  const t = useTranslations('filter');
  const ff = useMemo(() => filterableFields(fields), [fields]);
  const flat = flatConditions(value);
  const [advanced, setAdvanced] = useState(false);
  const [draft, setDraft] = useState<Group>(() => fromFilter(value));
  const [pick, setPick] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // The open chip edits a local copy; it is applied on Enter or when the popover closes. Applying on every keystroke
  // re-keyed the chips (new ids from the server filter) and closed the editor after the first letter.
  const [draftCond, setDraftCond] = useState<Condition | null>(null);
  // Rows added from the picker stay local until they are complete, so half-filled chips do not hit the server.
  const [pending, setPending] = useState<Condition[]>([]);
  const conds = flat ?? [];
  const all = [...conds, ...pending];

  const commit = (list: Condition[]) => {
    const done = list.filter(isComplete);
    setPending(list.filter((c) => !isComplete(c)));
    onChange(toFilter({ kind: 'group', id: 'r', op: 'and', children: done }));
  };
  const update = (c: Condition) => commit(all.map((x) => (x.id === c.id ? c : x)));
  const remove = (id: string) => commit(all.filter((x) => x.id !== id));

  const addField = (f: FilterField) => {
    const op = operatorsFor(f.type)[0]!;
    const c: Condition = { kind: 'cond', id: newId(), field: f.path, op, value: defaultValueFor(f.type, op) };
    setPick(false);
    setPending((p) => [...p, c]);
    setDraftCond(c);
    setEditing(c.id);
  };
  const openChip = (c: Condition) => { setDraftCond(c); setEditing(c.id); };
  const closeChip = () => {
    if (draftCond) update(draftCond);
    setDraftCond(null);
    setEditing(null);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="group" aria-label={t('filters')}>
      <FilterIcon size={14} className="text-fg-muted" aria-hidden />
      {flat === null ? (
        <span className={filterChip}>
          <button type="button" className="pr-1 pl-2.5 font-semibold text-ink" onClick={() => { setDraft(fromFilter(value)); setAdvanced(true); }}>{t('advancedActive', { count: countConditions(fromFilter(value)) })}</button>
          <button type="button" aria-label={t('clear')} className="flex w-[26px] items-center justify-center text-fg-subtle hover:text-ink" onClick={() => onChange({})}><CloseIcon size={12} /></button>
        </span>
      ) : (
        all.map((c) => (
          <Popover
            key={c.id}
            open={editing === c.id}
            onOpenChange={(o) => (o ? openChip(c) : closeChip())}
            trigger={
              <span className={filterChip}>
                <button type="button" aria-haspopup="dialog" className="inline-flex items-center gap-[5px] pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-focus">
                  <span className="text-fg-muted">{describeParts(c, ff, t).label}</span>
                  <span className="text-fg-subtle">{describeParts(c, ff, t).op}</span>
                  <span className="font-semibold text-ink">{describeParts(c, ff, t).value}</span>
                </button>
                <button type="button" aria-label={t('removeRule')} className="flex w-[26px] items-center justify-center text-fg-subtle outline-none hover:text-ink" onClick={(e) => { e.stopPropagation(); remove(c.id); }}><CloseIcon size={12} /></button>
              </span>
            }
          >
            <div onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); closeChip(); } }}>
              <ConditionEditor fields={ff} cond={editing === c.id && draftCond ? draftCond : c} onChange={setDraftCond} />
            </div>
          </Popover>
        ))
      )}
      {flat !== null && (
        <Popover open={pick} onOpenChange={setPick} trigger={<button type="button" className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-dashed border-ring-control px-2.5 text-md text-fg-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={13} aria-hidden />{t('addFilter')}</button>}>
          <ul className="max-h-72 w-56 overflow-auto" aria-label={t('field')}>
            {ff.map((f) => (
              <li key={f.path}><button type="button" className="w-full rounded px-2 py-1 text-left text-base hover:bg-surface-hover" onClick={() => addField(f)}>{f.label}</button></li>
            ))}
          </ul>
        </Popover>
      )}
      <button type="button" className="h-[30px] rounded-[8px] px-2 text-md text-fg-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus" onClick={() => { setDraft(fromFilter(value)); setAdvanced(true); }}>{t('advanced')}</button>
      <Dialog
        open={advanced}
        onOpenChange={setAdvanced}
        title={t('advancedTitle')}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft({ kind: 'group', id: newId(), op: 'and', children: [] })}>{t('clearAll')}</Button>
            <Button variant="primary" onClick={() => { onChange(toFilter(draft)); setPending([]); setAdvanced(false); }}>{t('apply')}</Button>
          </>
        }
      >
        <FilterTreeEditor fields={ff} value={draft} onChange={setDraft} />
      </Dialog>
    </div>
  );
}
