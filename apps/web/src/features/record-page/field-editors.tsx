'use client';

import { useEffect, useRef, useState } from 'react';
import { Checkbox, CurrencyInput, Input, MultiSelect, Select, type MoneyValue } from '@kasuwa/ui';
import type { FieldMetadata } from '@/lib/contracts';
import { relationTarget, RelationEditor } from './relation-field';

/**
 * Inline editors per field type. Until the S2 cell-editor registry lands these are the record page's own,
 * deliberately simple: each takes the stored value and returns the value to PATCH.
 */
export const EDITABLE_TYPES = new Set<string>([
  'TEXT', 'NUMBER', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'MULTI_SELECT', 'CURRENCY', 'FULL_NAME', 'EMAILS', 'PHONES', 'LINKS', 'RELATION',
]);

export const isEditable = (f: Pick<FieldMetadata, 'type' | 'isSystem' | 'relation'>): boolean =>
  EDITABLE_TYPES.has(f.type) && !f.isSystem && (f.type !== 'RELATION' || relationTarget(f) !== null);

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Pure: turns the editor's draft into the value PATCHed to the API. Exported for tests. */
export function toStoredValue(field: Pick<FieldMetadata, 'type'>, draft: unknown, previous: unknown): unknown {
  switch (field.type) {
    case 'TEXT': return str(draft).trim() === '' ? null : str(draft);
    case 'NUMBER': {
      if (str(draft).trim() === '') return null;
      const n = Number(draft);
      return Number.isFinite(n) ? n : previous ?? null;
    }
    case 'NUMERIC': return str(draft).trim() === '' ? null : str(draft).trim();
    case 'DATE': return str(draft) || null;
    case 'DATE_TIME': return str(draft) ? new Date(str(draft)).toISOString() : null;
    case 'EMAILS': return str(draft).trim() ? { ...obj(previous), primaryEmail: str(draft).trim() } : null;
    case 'PHONES': return str(draft).trim() ? { ...obj(previous), primaryPhoneNumber: str(draft).trim() } : null;
    case 'LINKS': return str(draft).trim() ? { ...obj(previous), primaryLinkUrl: str(draft).trim() } : null;
    default: return draft;
  }
}

/** Pure: the string the text-like editors start from. */
export function toDraftText(field: Pick<FieldMetadata, 'type'>, value: unknown): string {
  switch (field.type) {
    case 'EMAILS': return str(obj(value).primaryEmail);
    case 'PHONES': return str(obj(value).primaryPhoneNumber);
    case 'LINKS': return str(obj(value).primaryLinkUrl);
    case 'DATE_TIME': return value ? new Date(str(value)).toISOString().slice(0, 16) : '';
    default: return str(value);
  }
}

type EditorProps = {
  field: FieldMetadata;
  value: unknown;
  onCommit: (v: unknown) => void;
  onCancel: () => void;
  labels: { first: string; last: string; empty: string };
};

/** Renders the right editor, already focused. Enter or blur commits, Escape cancels. */
export function FieldEditor({ field, value, onCommit, onCancel, labels }: EditorProps) {
  switch (field.type) {
    case 'BOOLEAN':
      return <Checkbox aria-label={field.label} checked={!!value} onCheckedChange={(c) => onCommit(c === true)} autoFocus />;
    case 'SELECT':
      return (
        <Select
          aria-label={field.label}
          value={str(value)}
          onValueChange={(v) => onCommit(v)}
          options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))}
          placeholder={labels.empty}
        />
      );
    case 'MULTI_SELECT':
      return (
        <MultiSelect
          aria-label={field.label}
          value={Array.isArray(value) ? (value as string[]) : []}
          onValueChange={(v) => onCommit(v)}
          options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))}
        />
      );
    case 'RELATION':
      return <RelationEditor field={field} value={value} onCommit={onCommit} onCancel={onCancel} />;
    case 'CURRENCY':
      return <CurrencyInput value={(value as MoneyValue) ?? null} onValueChange={(v) => onCommit(v)} aria-label={field.label} />;
    case 'FULL_NAME':
      return <FullNameEditor value={obj(value)} labels={labels} onCommit={onCommit} onCancel={onCancel} />;
    default:
      return <TextLikeEditor field={field} value={value} onCommit={onCommit} onCancel={onCancel} />;
  }
}

function TextLikeEditor({ field, value, onCommit, onCancel }: Pick<EditorProps, 'field' | 'value' | 'onCommit' | 'onCancel'>) {
  const [draft, setDraft] = useState(toDraftText(field, value));
  const done = useRef(false);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    onCommit(toStoredValue(field, draft, value));
  };
  const type = field.type === 'NUMBER' || field.type === 'NUMERIC' ? 'number' : field.type === 'DATE' ? 'date' : field.type === 'DATE_TIME' ? 'datetime-local' : field.type === 'EMAILS' ? 'email' : field.type === 'LINKS' ? 'url' : 'text';
  return (
    <Input
      autoFocus
      aria-label={field.label}
      type={type}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          done.current = true;
          onCancel();
        }
      }}
    />
  );
}

function FullNameEditor({ value, labels, onCommit, onCancel }: { value: Record<string, unknown>; labels: EditorProps['labels']; onCommit: (v: unknown) => void; onCancel: () => void }) {
  const [first, setFirst] = useState(str(value.firstName));
  const [last, setLast] = useState(str(value.lastName));
  const wrap = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    onCommit({ firstName: first.trim(), lastName: last.trim() });
  };
  useEffect(() => wrap.current?.querySelector('input')?.focus(), []);
  return (
    <div
      ref={wrap}
      className="flex gap-1"
      onBlur={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node | null)) commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          done.current = true;
          onCancel();
        }
      }}
    >
      <Input aria-label={labels.first} value={first} onChange={(e) => setFirst(e.target.value)} />
      <Input aria-label={labels.last} value={last} onChange={(e) => setLast(e.target.value)} />
    </div>
  );
}
