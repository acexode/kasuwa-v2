'use client';

import * as RPopover from '@radix-ui/react-popover';
import { CheckIcon, ChevronDownIcon } from '../icons';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { fuzzyScore } from '../lib/fuzzy';
import { fieldControl, fullUnlessSized, Input } from './actions';
import { TAG_COLORS, Tag, tagClass, type TagColor } from './display';
import { ICON_MAP } from './icon-map';
import { Popover } from './overlays';

export type ComboOption = { value: string; label: string; description?: string; color?: TagColor; disabled?: boolean };

type BaseProps = {
  options: ComboOption[];
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  /** Async mode: called on every query change; skip local filtering with `filter={false}`. */
  onSearch?: (q: string) => void;
  filter?: boolean;
  'aria-label'?: string;
};

type Props = BaseProps & {
  multiple: boolean;
  selected: string[];
  onChange: (next: string[]) => void;
};

function ComboboxBase({ options, placeholder, emptyText = 'No results', disabled, id, className, onSearch, filter = true, multiple, selected, onChange, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => {
    if (!filter || !query) return options;
    return options
      .map((o) => ({ o, s: fuzzyScore(query, o.label) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.o);
  }, [options, query, filter]);

  const byValue = (v: string) => options.find((o) => o.value === v);
  const toggle = (o: ComboOption) => {
    if (o.disabled) return;
    if (multiple) {
      onChange(selected.includes(o.value) ? selected.filter((v) => v !== o.value) : [...selected, o.value]);
      setQuery('');
    } else {
      onChange([o.value]);
      setQuery('');
      setOpen(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(visible.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      const o = visible[active];
      if (o) toggle(o);
    } else if (e.key === 'Escape') {
      if (open) {
        e.stopPropagation();
        setOpen(false);
      }
    } else if (e.key === 'Backspace' && multiple && !query && selected.length) {
      onChange(selected.slice(0, -1));
    }
  };

  const single = !multiple ? byValue(selected[0] ?? '') : undefined;

  return (
    <RPopover.Root open={open && !disabled} onOpenChange={setOpen}>
      <RPopover.Anchor asChild>
        <div
          className={cn(fieldControl, 'flex min-h-[var(--k-ctl-h)] flex-wrap items-center gap-1 py-1 focus-within:border-focus focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus', fullUnlessSized(className), disabled && 'opacity-50', className)}
          onClick={() => inputRef.current?.focus()}
        >
          {multiple &&
            selected.map((v) => (
              <Tag key={v} color={byValue(v)?.color} onRemove={() => onChange(selected.filter((x) => x !== v))}>
                {byValue(v)?.label ?? v}
              </Tag>
            ))}
          <input
            ref={inputRef}
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-label={rest['aria-label']}
            aria-activedescendant={open && visible[active] ? `${listId}-${visible[active]!.value}` : undefined}
            disabled={disabled}
            value={query}
            placeholder={single ? single.label : selected.length ? undefined : placeholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setOpen(true);
              onSearch?.(e.target.value);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKey}
            className={cn('min-w-12 flex-1 bg-transparent py-0.5 outline-none', single ? 'placeholder:text-fg' : 'placeholder:text-fg-subtle')}
          />
          <ChevronDownIcon size={14} className="shrink-0 text-fg-subtle" aria-hidden />
        </div>
      </RPopover.Anchor>
      <RPopover.Portal>
        <RPopover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (inputRef.current?.parentElement?.contains(e.target as Node)) e.preventDefault();
          }}
          className="z-popover max-h-64 w-[var(--radix-popover-trigger-width)] overflow-auto rounded-menu bg-surface p-1 shadow-[var(--k-shadow-overlay)]"
        >
          <ul id={listId} role="listbox" aria-multiselectable={multiple || undefined}>
            {visible.length === 0 && <li className="px-2 py-2 text-base text-fg-subtle">{emptyText}</li>}
            {visible.map((o, i) => {
              const sel = selected.includes(o.value);
              return (
                <li
                  key={o.value}
                  id={`${listId}-${o.value}`}
                  role="option"
                  aria-selected={sel}
                  aria-disabled={o.disabled}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => toggle(o)}
                  className={cn('flex min-h-9 cursor-default items-center gap-2 rounded-chip px-2 text-base', i === active && 'bg-seg-track', o.disabled && 'opacity-50')}
                >
                  {o.color && <span className={cn('size-2 rounded-full', tagClass[o.color].split(' ')[0])} />}
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.description && <span className="text-sm text-fg-subtle">{o.description}</span>}
                  {sel && <CheckIcon size={12} />}
                </li>
              );
            })}
          </ul>
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

export type ComboboxProps = BaseProps & { value: string | null; onValueChange: (v: string | null) => void };

/** Searchable single select. For async search pass `onSearch` and `filter={false}`. */
export function Combobox({ value, onValueChange, ...p }: ComboboxProps) {
  return <ComboboxBase {...p} multiple={false} selected={value ? [value] : []} onChange={(v) => onValueChange(v[0] ?? null)} />;
}

export type MultiSelectProps = BaseProps & { value: string[]; onValueChange: (v: string[]) => void };

/** Searchable multi select; selected options render as removable Tags. */
export function MultiSelect({ value, onValueChange, ...p }: MultiSelectProps) {
  return <ComboboxBase {...p} multiple selected={value} onChange={onValueChange} />;
}

/* ---------- ColorPicker (option colours) ---------- */
export type ColorPickerProps = { value: TagColor; onValueChange: (c: TagColor) => void; label?: string };

export function ColorPicker({ value, onValueChange, label = 'Colour' }: ColorPickerProps) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {TAG_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          onClick={() => onValueChange(c)}
          className={cn('flex size-6 items-center justify-center rounded-full border-2', tagClass[c], value === c ? 'border-fg' : 'border-transparent')}
        >
          {value === c && <CheckIcon size={12} />}
        </button>
      ))}
    </div>
  );
}

/* ---------- IconPicker ---------- */
export type IconPickerProps = { value?: string | null; onValueChange: (name: string) => void; trigger: ReactNode; searchLabel?: string };

export function IconPicker({ value, onValueChange, trigger, searchLabel = 'Search icons' }: IconPickerProps) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const names = Object.keys(ICON_MAP).filter((n) => fuzzyScore(q, n) > 0);
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={trigger} className="w-64">
      <Input aria-label={searchLabel} placeholder={searchLabel} value={q} onChange={(e) => setQ(e.target.value)} />
      <div role="listbox" aria-label="Icons" className="mt-2 grid max-h-48 grid-cols-8 gap-1 overflow-auto">
        {names.map((n) => {
          const I = ICON_MAP[n]!;
          return (
            <button
              key={n}
              type="button"
              role="option"
              aria-selected={value === n}
              aria-label={n}
              title={n}
              onClick={() => {
                onValueChange(n);
                setOpen(false);
              }}
              className={cn('flex size-7 items-center justify-center rounded-chip hover:bg-seg-track', value === n && 'bg-jade-tint text-jade-text')}
            >
              <I size={16} />
            </button>
          );
        })}
      </div>
    </Popover>
  );
}
