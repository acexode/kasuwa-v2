'use client';

import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '../icons';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../lib/cn';
import { fieldControl, IconButton, Input } from './actions';
import { Popover } from './overlays';

/** Dates are plain 'YYYY-MM-DD' strings so there is no time zone drift. */
export const toYmd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export type CalendarProps = {
  value: string | null;
  onSelect: (ymd: string) => void;
  /** 0 = Sunday ... 6 = Saturday. Nigeria/ISO users usually want 1 (Monday). */
  weekStartsOn?: number;
  locale?: string;
  prevLabel?: string;
  nextLabel?: string;
};

export function Calendar({ value, onSelect, weekStartsOn = 1, locale = 'en', prevLabel = 'Previous month', nextLabel = 'Next month' }: CalendarProps) {
  const selected = value ? fromYmd(value) : null;
  const [focus, setFocus] = useState(() => selected ?? new Date());
  const gridRef = useRef<HTMLDivElement>(null);
  const [shouldFocus, setShouldFocus] = useState(false);

  useEffect(() => {
    if (shouldFocus) gridRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
  }, [focus, shouldFocus]);

  const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
  const lead = (first.getDay() - weekStartsOn + 7) % 7;
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i - lead));
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
  const wdFmt = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const weekdays = Array.from({ length: 7 }, (_, i) => wdFmt.format(new Date(2023, 0, 1 + ((weekStartsOn + i) % 7))));
  const today = toYmd(new Date());

  const move = (n: number) => {
    setShouldFocus(true);
    setFocus((f) => addDays(f, n));
  };
  const onKey = (e: KeyboardEvent) => {
    const map: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, PageUp: -30, PageDown: 30 };
    if (e.key in map) {
      e.preventDefault();
      move(map[e.key]!);
    }
  };

  return (
    <div className="w-56">
      <div className="mb-1 flex items-center justify-between">
        <IconButton size="sm" label={prevLabel} icon={<ChevronLeftIcon size={14} />} onClick={() => setFocus(new Date(focus.getFullYear(), focus.getMonth() - 1, 1))} />
        <div aria-live="polite" className="text-base font-medium">
          {monthFmt.format(focus)}
        </div>
        <IconButton size="sm" label={nextLabel} icon={<ChevronRightIcon size={14} />} onClick={() => setFocus(new Date(focus.getFullYear(), focus.getMonth() + 1, 1))} />
      </div>
      <div ref={gridRef} role="grid" onKeyDown={onKey} className="grid grid-cols-7 gap-px text-center text-sm">
        {weekdays.map((w) => (
          <div key={w} role="columnheader" className="py-1 text-xs text-fg-subtle">
            {w}
          </div>
        ))}
        {days.map((d) => {
          const ymd = toYmd(d);
          const inMonth = d.getMonth() === focus.getMonth();
          const isSel = value === ymd;
          return (
            <button
              key={ymd}
              type="button"
              role="gridcell"
              aria-selected={isSel}
              aria-label={d.toDateString()}
              aria-current={ymd === today ? 'date' : undefined}
              tabIndex={ymd === toYmd(focus) ? 0 : -1}
              onClick={() => onSelect(ymd)}
              className={cn(
                'h-8 rounded-chip tabular-nums hover:bg-seg-track',
                !inMonth && 'text-fg-subtle',
                ymd === today && 'font-semibold text-jade-text shadow-[inset_0_0_0_1px_var(--k-ring-control)]',
                isSel && 'bg-jade !text-fg-on-primary font-semibold shadow-none hover:bg-jade-deep',
              )}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export type DatePickerProps = {
  value: string | null;
  onValueChange: (ymd: string | null) => void;
  placeholder?: string;
  locale?: string;
  weekStartsOn?: number;
  disabled?: boolean;
  id?: string;
  clearLabel?: string;
};

export function DatePicker({ value, onValueChange, placeholder = 'Pick a date', locale = 'en', weekStartsOn, disabled, id, clearLabel = 'Clear' }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const text = value ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(fromYmd(value)) : '';
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button id={id} type="button" disabled={disabled} className={cn(fieldControl, 'flex h-[var(--k-ctl-h)] w-full items-center gap-2 text-left', !text && 'text-fg-subtle')}>
          <CalendarIcon size={14} className="shrink-0 text-fg-subtle" aria-hidden />
          <span className="flex-1 truncate">{text || placeholder}</span>
        </button>
      }
    >
      <Calendar
        value={value}
        locale={locale}
        weekStartsOn={weekStartsOn}
        onSelect={(d) => {
          onValueChange(d);
          setOpen(false);
        }}
      />
      {value && (
        <button type="button" className="mt-1 w-full rounded py-1 text-sm text-fg-muted hover:bg-surface-active" onClick={() => (onValueChange(null), setOpen(false))}>
          {clearLabel}
        </button>
      )}
    </Popover>
  );
}

export type DateTimePickerProps = Omit<DatePickerProps, 'value' | 'onValueChange'> & {
  /** ISO instant (e.g. 2026-03-01T14:30:00.000Z) or null. Shown and edited in the browser's local zone. */
  value: string | null;
  onValueChange: (iso: string | null) => void;
  timeLabel?: string;
};

export function DateTimePicker({ value, onValueChange, placeholder = 'Pick date and time', locale = 'en', weekStartsOn, disabled, id, timeLabel = 'Time', clearLabel = 'Clear' }: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const d = value ? new Date(value) : null;
  const ymd = d ? toYmd(d) : null;
  const hm = d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '09:00';
  const emit = (day: string, time: string) => {
    const [h, m] = time.split(':').map(Number);
    const base = fromYmd(day);
    base.setHours(h ?? 0, m ?? 0, 0, 0);
    onValueChange(base.toISOString());
  };
  const text = d ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d) : '';
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button id={id} type="button" disabled={disabled} className={cn(fieldControl, 'flex h-[var(--k-ctl-h)] w-full items-center gap-2 text-left', !text && 'text-fg-subtle')}>
          <CalendarIcon size={14} className="shrink-0 text-fg-subtle" aria-hidden />
          <span className="flex-1 truncate">{text || placeholder}</span>
        </button>
      }
    >
      <Calendar value={ymd} locale={locale} weekStartsOn={weekStartsOn} onSelect={(day) => emit(day, hm)} />
      <div className="mt-2 flex items-center gap-2">
        <Input type="time" aria-label={timeLabel} value={hm} onChange={(e) => e.target.value && emit(ymd ?? toYmd(new Date()), e.target.value)} />
        {value && (
          <button type="button" className="rounded px-2 py-1 text-sm text-fg-muted hover:bg-surface-active" onClick={() => (onValueChange(null), setOpen(false))}>
            {clearLabel}
          </button>
        )}
      </div>
    </Popover>
  );
}
