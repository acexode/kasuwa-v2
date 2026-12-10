'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { Checkbox, CurrencyInput, DatePicker, DateTimePicker, IconButton, Input, MultiSelect, Select, Textarea, type MoneyValue, CloseIcon, PlusIcon, StarIcon } from '@kasuwa/ui';
import type { FieldMetadata } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import {
  ADDRESS_PARTS, emailsToList, fromDraft, linksToList, listEntryError, listToEmails, listToLinks, listToPhones, phonesToList, toAddress, toDraft,
} from './codec';
import { RefMultiPicker, RefPicker } from './pickers';
import { refTarget } from './targets';
import { NgLocationPicker } from '@/features/w24d/data-model/ng-location-picker';

export type FieldInputProps = {
  field: FieldMetadata;
  value: unknown;
  /** Called once with the value to store. */
  onCommit: (v: unknown) => void;
  onCancel: () => void;
  autoFocus?: boolean;
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Several inputs that commit together: Enter in any input or focus leaving the group commits, Escape cancels. */
function Group({ children, onCommit, onCancel, className }: { children: ReactNode; onCommit: () => void | false; onCancel: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    // A refused commit (validation) leaves the group open for another try.
    if (onCommit() === false) done.current = false;
  };
  return (
    <div
      ref={ref}
      className={className}
      onBlur={(e) => {
        // A picker's list is rendered outside the group; focus moving into it is not leaving.
        if ((e.relatedTarget as HTMLElement | null)?.closest?.('[data-radix-popper-content-wrapper]')) return;
        if (!ref.current?.contains(e.relatedTarget as Node | null)) finish();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); finish(); }
        if (e.key === 'Escape') { e.preventDefault(); done.current = true; onCancel(); }
      }}
    >
      {children}
    </div>
  );
}

/** Single text-like control (text, numbers, long text, JSON, coordinates). Invalid input stays open and flags itself. */
function DraftEditor({ field, value, onCommit, onCancel, autoFocus = true }: FieldInputProps) {
  const t = useTranslations('fields');
  const [draft, setDraft] = useState(toDraft(field, value));
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const multiline = field.type === 'RICH_TEXT' || field.type === 'RAW_JSON';
  const commit = () => {
    if (done.current) return;
    const r = fromDraft(field, draft, value);
    if (!r.ok) { setError(t(`error.${r.error}`)); return; }
    done.current = true;
    onCommit(r.value);
  };
  const type = field.type === 'NUMBER' || field.type === 'NUMERIC' || field.type === 'DURATION' ? 'number' : 'text';
  const common = {
    autoFocus,
    'aria-label': field.label,
    'aria-invalid': error !== null,
    value: draft,
    onChange: (e: { target: { value: string } }) => { setDraft(e.target.value); setError(null); },
    onBlur: commit,
  };
  const placeholder = field.type === 'GEOLOCATION' ? t('coordinatesHint') : field.type === 'ARRAY' ? t('commaHint') : field.type === 'DURATION' ? t('secondsHint') : undefined;
  return (
    <div className="flex w-full flex-col gap-0.5">
      {multiline ? (
        <Textarea
          {...common}
          rows={4}
          className={field.type === 'RAW_JSON' ? 'font-mono text-xs' : undefined}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
            if (e.key === 'Escape') { done.current = true; onCancel(); }
          }}
        />
      ) : (
        <Input
          {...common}
          type={type}
          step={type === 'number' ? 'any' : undefined}
          placeholder={placeholder}
          className="h-7 w-full"
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            if (e.key === 'Escape') { e.preventDefault(); done.current = true; onCancel(); }
          }}
        />
      )}
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </div>
  );
}

function RatingEditor({ field, value, onCommit }: FieldInputProps) {
  const t = useTranslations('fields');
  const max = typeof (field.settings as { max?: unknown } | null)?.max === 'number' ? (field.settings as { max: number }).max : 5;
  const n = Number(value) || 0;
  return (
    <span className="inline-flex items-center gap-0.5" role="group" aria-label={field.label}>
      {Array.from({ length: max }, (_, i) => (
        <button key={i} type="button" aria-label={t('rateStars', { count: i + 1 })} aria-pressed={i < n} onClick={() => onCommit(i + 1 === n ? null : i + 1)} className="rounded p-0.5 hover:bg-surface-active">
          <StarIcon size={16} aria-hidden className={i < n ? 'fill-current text-ink' : 'text-ring-control'} />
        </button>
      ))}
    </span>
  );
}

/** First entry is the primary; extra entries are the additional values. Used for emails, phones and links. */
function ListEditor({ field, value, onCommit, onCancel, autoFocus = true }: FieldInputProps) {
  const t = useTranslations('fields');
  const type = field.type as 'EMAILS' | 'PHONES' | 'LINKS';
  const initial = type === 'EMAILS' ? emailsToList(value) : type === 'PHONES' ? phonesToList(value) : linksToList(value);
  const [items, setItems] = useState<string[]>(initial.length ? initial : ['']);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, v: string) => { setItems((s) => s.map((x, j) => (j === i ? v : x))); setError(null); };
  const build = () => {
    const bad = items.map((x) => listEntryError(type, x)).find(Boolean);
    if (bad) { setError(t(`error.${bad}`)); return false; }
    onCommit(type === 'EMAILS' ? listToEmails(items.map((x) => x.toLowerCase()), value) : type === 'PHONES' ? listToPhones(items, value) : listToLinks(items, value));
    return true;
  };
  return (
    <Group onCommit={() => (build() ? undefined : false)} onCancel={onCancel} className="flex w-full flex-col gap-1">
      {items.map((x, i) => (
        <div key={i} className="flex items-center gap-1">
          <Input
            autoFocus={autoFocus && i === 0}
            aria-label={i === 0 ? field.label : `${field.label} ${i + 1}`}
            aria-invalid={error !== null && !!listEntryError(type, x)}
            type={type === 'EMAILS' ? 'email' : type === 'LINKS' ? 'url' : 'tel'}
            className="h-7 w-full"
            value={x}
            onChange={(e) => set(i, e.target.value)}
          />
          {items.length > 1 && <IconButton size="sm" variant="ghost" label={t('removeEntry')} icon={<CloseIcon size={12} />} onClick={() => setItems((s) => s.filter((_, j) => j !== i))} />}
        </div>
      ))}
      <button type="button" className="inline-flex w-fit items-center gap-1 text-xs text-fg-muted hover:text-fg" onClick={() => setItems((s) => [...s, ''])}>
        <PlusIcon size={12} aria-hidden />{t('addEntry')}
      </button>
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </Group>
  );
}

function FullNameEditor({ field, value, onCommit, onCancel, autoFocus = true }: FieldInputProps) {
  const t = useTranslations('fields');
  const v = obj(value);
  const [first, setFirst] = useState(str(v.firstName));
  const [last, setLast] = useState(str(v.lastName));
  return (
    <Group onCommit={() => onCommit(first.trim() || last.trim() ? { firstName: first.trim(), lastName: last.trim() } : null)} onCancel={onCancel} className="flex w-full gap-1">
      <Input autoFocus={autoFocus} aria-label={`${field.label}: ${t('firstName')}`} placeholder={t('firstName')} className="h-7" value={first} onChange={(e) => setFirst(e.target.value)} />
      <Input aria-label={`${field.label}: ${t('lastName')}`} placeholder={t('lastName')} className="h-7" value={last} onChange={(e) => setLast(e.target.value)} />
    </Group>
  );
}

function AddressEditor({ field, value, onCommit, onCancel, autoFocus = true }: FieldInputProps) {
  const t = useTranslations('fields');
  const v = obj(value);
  const [parts, setParts] = useState<Record<string, string>>(() => Object.fromEntries(ADDRESS_PARTS.map((k) => [k, str(v[k])])));
  return (
    <Group onCommit={() => onCommit(toAddress(parts, value))} onCancel={onCancel} className="grid w-full grid-cols-2 gap-1">
      {ADDRESS_PARTS.map((k, i) => (k === 'state' ? null : k === 'lga' ? (
        <NgLocationPicker key={k} label={field.label} state={parts.state ?? ''} lga={parts.lga ?? ''} onChange={(n) => setParts((s) => ({ ...s, ...n }))} />
      ) : (
        <Input
          key={k}
          autoFocus={autoFocus && i === 0}
          aria-label={`${field.label}: ${t(`address.${k}`)}`}
          placeholder={t(`address.${k}`)}
          className={k === 'street1' || k === 'street2' ? 'col-span-2 h-7' : 'h-7'}
          value={parts[k] ?? ''}
          onChange={(e) => setParts((s) => ({ ...s, [k]: e.target.value }))}
        />
      )))}
    </Group>
  );
}

/** The editor for a field's type, already focused. Selecting/toggling commits at once; text commits on Enter or blur. */
export function FieldInput(props: FieldInputProps) {
  const { field, value, onCommit, onCancel } = props;
  const t = useTranslations('fields');
  const fmt = useFormat();
  const opts = (field.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const target = refTarget(field);

  if (target && field.type !== 'ARRAY') {
    return <RefPicker target={target} label={field.label} value={typeof value === 'string' && value ? value : null} onChange={onCommit} onCancel={onCancel} />;
  }
  if (target && field.type === 'ARRAY') {
    return <RefMultiPicker target={target} label={field.label} value={Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []} onChange={onCommit} />;
  }

  switch (field.type) {
    case 'BOOLEAN':
      return <Checkbox aria-label={field.label} checked={!!value} onCheckedChange={(c) => onCommit(c === true)} autoFocus={props.autoFocus} />;
    case 'SELECT':
      return <Select aria-label={field.label} value={str(value) || undefined} onValueChange={(v) => onCommit(v)} options={opts} placeholder={t('choose')} className="w-full" />;
    case 'MULTI_SELECT':
      return <MultiSelect aria-label={field.label} value={Array.isArray(value) ? (value as string[]) : []} onValueChange={(v) => onCommit(v)} options={opts} className="w-full" />;
    case 'DATE':
      return <DatePicker value={str(value) || null} onValueChange={(v) => onCommit(v)} weekStartsOn={fmt.weekStartsOn} locale={fmt.locale} />;
    case 'DATE_TIME':
      return <DateTimePicker value={str(value) || null} onValueChange={(v: string | null) => onCommit(v)} weekStartsOn={fmt.weekStartsOn} locale={fmt.locale} />;
    case 'RATING':
      return <RatingEditor {...props} />;
    case 'CURRENCY':
      return <CurrencyInput value={(value as MoneyValue) ?? null} onValueChange={(v) => onCommit(v)} aria-label={field.label} defaultCurrency={fmt.currency} />;
    case 'FULL_NAME':
      return <FullNameEditor {...props} />;
    case 'ADDRESS':
      return <AddressEditor {...props} />;
    case 'EMAILS':
    case 'PHONES':
    case 'LINKS':
      return <ListEditor {...props} />;
    default:
      return <DraftEditor {...props} />;
  }
}
