'use client';

import { Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@kasuwa/ui';
import type { FieldMetadata } from '@/lib/contracts';
import { isFieldEditable, sameValue } from './codec';
import { FieldDisplay } from './field-display';
import { FieldInput } from './field-input';

export type InlineFieldProps = {
  field: FieldMetadata;
  value: unknown;
  /** Called with the new value; not called when nothing changed. */
  onSave: (v: unknown) => void;
  pending?: boolean;
  mode?: 'compact' | 'full';
  readOnly?: boolean;
  /** Replaces the muted "Choose…" placeholder, e.g. "Add phone"; shown on hover or focus only. */
  emptyLabel?: string;
};

/**
 * A value that turns into its editor on click (Twenty's "inline cell"): display, editor, then save.
 * Booleans toggle at once. Empty values show a muted placeholder that is itself the click target.
 */
export function InlineField({ field, value, onSave, pending, mode = 'full', readOnly, emptyLabel }: InlineFieldProps) {
  const t = useTranslations('fields');
  const [editing, setEditing] = useState(false);
  const editable = !readOnly && isFieldEditable(field);

  const commit = (v: unknown) => {
    setEditing(false);
    if (!sameValue(v, value)) onSave(v);
  };

  if (editing) return <FieldInput field={field} value={value} onCommit={commit} onCancel={() => setEditing(false)} />;

  const display = (
    <FieldDisplay field={field} value={value} mode={mode} empty={editable ? (emptyLabel
      ? <span className="inline-flex items-center gap-1 text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"><Plus size={12} aria-hidden />{emptyLabel}</span>
      : <span className="text-fg-subtle">{t('empty')}</span>) : undefined} />
  );
  if (!editable) return <span className="block min-w-0 px-1">{display}</span>;

  const start = () => (field.type === 'BOOLEAN' ? commit(!value) : setEditing(true));
  return (
    <div
      className={cn('group flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-1 rounded-chip px-1 hover:bg-seg-track', pending && 'opacity-60')}
      onClick={start}
    >
      <span className="min-w-0 flex-1">{display}</span>
      <button
        type="button"
        aria-label={t('edit', { field: field.label })}
        onClick={(e) => { e.stopPropagation(); start(); }}
        className="shrink-0 rounded p-0.5 text-fg-subtle opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Pencil size={12} aria-hidden />
      </button>
    </div>
  );
}
