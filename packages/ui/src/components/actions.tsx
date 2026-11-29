'use client';

import * as RCheckbox from '@radix-ui/react-checkbox';
import * as RPopover from '@radix-ui/react-popover';
import * as RRadio from '@radix-ui/react-radio-group';
import * as RSelect from '@radix-ui/react-select';
import * as RSwitch from '@radix-ui/react-switch';
import { CheckIcon, ChevronDownIcon, IconComponent, MinusIcon, SearchIcon, SpinnerIcon } from '../icons';
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '../lib/cn';
import { fuzzyScore } from '../lib/fuzzy';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'tertiary' | 'danger' | 'confirm' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

/** The design's 2px gap + 2px jade ring, drawn as an outline so it never fights the variant shadows. */
export const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-jade text-fg-on-primary font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] hover:bg-jade-deep active:bg-jade-deep active:shadow-none disabled:bg-surface-sunken disabled:text-text-disabled disabled:shadow-none',
  accent: 'bg-accent text-fg-on-accent font-semibold hover:bg-accent-hover disabled:bg-surface-sunken disabled:text-text-disabled',
  secondary: 'bg-surface text-ink border border-ring-control hover:bg-seg-track active:bg-ring disabled:bg-surface-sunken disabled:text-text-disabled disabled:border-divider',
  ghost: 'text-slate-strong hover:bg-seg-track hover:text-ink active:bg-ring disabled:text-text-disabled',
  tertiary: 'text-jade-text font-semibold hover:underline disabled:text-text-disabled disabled:no-underline !px-1',
  // Red text only: the red fill belongs to the confirm dialog (`confirm`).
  danger: 'bg-surface text-status-critical-text border border-ring-control hover:bg-status-critical-tint hover:border-status-critical-tint disabled:bg-surface-sunken disabled:text-text-disabled disabled:border-divider',
  confirm: 'bg-danger text-fg-on-primary font-semibold hover:opacity-90 disabled:bg-surface-sunken disabled:text-text-disabled',
};
// Heights follow data-density (32 / 40 / 44); `lg` is Relay's 44px page-header size at every density.
const sizes: Record<ButtonSize, string> = {
  sm: 'h-[var(--k-ctl-h-sm)] px-2.5 text-base rounded-seg',
  md: 'h-[var(--k-ctl-h)] px-[var(--k-ctl-px)] text-base rounded-[var(--k-ctl-r)]',
  lg: 'h-11 px-4 text-md rounded-control',
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: ReactNode;
  loading?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', leftIcon, loading, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-2 font-medium whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed',
        focusRing,
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <SpinnerIcon size={14} aria-hidden className="k-spin" /> : leftIcon}
      {children}
    </button>
  );
});

export type IconButtonProps = Omit<ButtonProps, 'leftIcon' | 'children'> & { label: string; icon: ReactNode };

/** `label` is required: it is the accessible name. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, size = 'md', variant = 'ghost', className, ...rest },
  ref,
) {
  const sq = { sm: 'size-7', md: 'size-[var(--k-ctl-h-sm)]', lg: 'size-10' }[size];
  return (
    <Button ref={ref} variant={variant} size={size} aria-label={label} title={label} className={cn('!px-0', sq, className)} {...rest}>
      {icon}
    </Button>
  );
});

/** Adds w-full unless the caller sets its own width (we do not merge conflicting Tailwind classes). */
export const fullUnlessSized = (className?: string) => (className && /(^|\s)(w-|flex-1|size-)/.test(className) ? undefined : 'w-full');

export const fieldControl =
  'min-w-0 rounded-[var(--k-ctl-r)] border border-ring-control bg-field px-3 text-base text-ink placeholder:text-text-disabled hover:border-slate focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:border-divider disabled:bg-surface-sunken disabled:text-text-disabled aria-[invalid=true]:border-danger';

// Only real inputs: buttons and divs also match :read-only, which stripped the border and padding off Select and DatePicker triggers.
const readOnlyText = 'read-only:border-transparent read-only:bg-transparent read-only:px-0';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(fieldControl, readOnlyText, 'h-[var(--k-ctl-h)]', fullUnlessSized(className), className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, rows = 3, ...rest },
  ref,
) {
  return <textarea ref={ref} rows={rows} className={cn(fieldControl, readOnlyText, 'min-h-20 py-2.5', fullUnlessSized(className), className)} {...rest} />;
});

export type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number | null;
  onValueChange: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
};

/** Emits null for empty input; clamps to min/max on blur; ArrowUp/Down step. */
export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { value, onValueChange, min, max, step = 1, className, onBlur, onKeyDown, ...rest },
  ref,
) {
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  return (
    <Input
      ref={ref}
      inputMode="decimal"
      className={cn('tabular-nums', className)}
      value={value ?? ''}
      onChange={(e) => {
        const t = e.target.value.trim();
        if (t === '') return onValueChange(null);
        const n = Number(t);
        if (!Number.isNaN(n)) onValueChange(n);
      }}
      onBlur={(e) => {
        if (value != null && clamp(value) !== value) onValueChange(clamp(value));
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          onValueChange(clamp((value ?? 0) + (e.key === 'ArrowUp' ? step : -step)));
        }
        onKeyDown?.(e);
      }}
      {...rest}
    />
  );
});

export type FieldProps = { label: string; hint?: string; error?: string; children: (id: string) => ReactNode; className?: string };

/** Label + control + hint/error wrapper. Pass a render function so the control gets the id. */
export function Field({ label, hint, error, children, className }: FieldProps) {
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="text-sm font-medium text-slate-strong">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className="text-sm text-status-critical-text">
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-slate">{hint}</p>
      ) : null}
    </div>
  );
}

export type CheckboxProps = Omit<RCheckbox.CheckboxProps, 'onChange'> & {
  label?: ReactNode;
  /** `table` is the record-list form: 16px, 3px corners, a 1.5px inset ring (record-index design). */
  look?: 'default' | 'table';
};

export const Checkbox = forwardRef<HTMLButtonElement, CheckboxProps>(function Checkbox({ label, look, className, id, ...rest }, ref) {
  const gen = useId();
  const cid = id ?? gen;
  const box = (
    <RCheckbox.Root
      ref={ref}
      id={cid}
      className={cn(
        'flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border border-ring-control bg-field hover:border-slate data-[state=checked]:border-jade data-[state=checked]:bg-jade data-[state=indeterminate]:border-jade data-[state=indeterminate]:bg-jade disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-60',
        focusRing,
        look === 'table' && '!size-4 !rounded-[3px] !border-0 bg-surface shadow-[inset_0_0_0_1.5px_var(--k-ring-control)] hover:border-0 hover:bg-surface hover:shadow-[inset_0_0_0_1.5px_var(--k-slate)] data-[state=checked]:bg-jade data-[state=checked]:shadow-none data-[state=indeterminate]:bg-jade data-[state=indeterminate]:shadow-none',
        className,
      )}
      {...rest}
    >
      <RCheckbox.Indicator className="text-fg-on-primary">
        <CheckIcon size={look === 'table' ? 11 : 12} strokeWidth={3} className="in-data-[state=indeterminate]:hidden" />
        <MinusIcon size={12} strokeWidth={3} className="hidden in-data-[state=indeterminate]:block" />
      </RCheckbox.Indicator>
    </RCheckbox.Root>
  );
  if (!label) return box;
  return (
    <label htmlFor={cid} className="inline-flex items-center gap-2 text-base">
      {box}
      {label}
    </label>
  );
});

export type SwitchProps = RSwitch.SwitchProps & { label?: ReactNode };

export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch({ label, className, id, ...rest }, ref) {
  const gen = useId();
  const sid = id ?? gen;
  const sw = (
    <RSwitch.Root
      ref={ref}
      id={sid}
      className={cn('relative h-5 w-9 shrink-0 rounded-full bg-seg-track shadow-[inset_0_0_0_1px_var(--k-ring-control)] transition-colors data-[state=checked]:bg-jade data-[state=checked]:shadow-none disabled:cursor-not-allowed disabled:opacity-50', focusRing, className)}
      {...rest}
    >
      <RSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-surface shadow-sm transition-transform data-[state=checked]:translate-x-[18px] motion-reduce:transition-none" />
    </RSwitch.Root>
  );
  if (!label) return sw;
  return (
    <label htmlFor={sid} className="inline-flex items-center gap-2 text-base">
      {sw}
      {label}
    </label>
  );
});

export type RadioOption = { value: string; label: ReactNode; disabled?: boolean };
export type RadioGroupProps = RRadio.RadioGroupProps & { options: RadioOption[] };

export function RadioGroup({ options, className, ...rest }: RadioGroupProps) {
  const gid = useId();
  return (
    <RRadio.Root className={cn('flex flex-col gap-1.5', className)} {...rest}>
      {options.map((o) => (
        <label key={o.value} htmlFor={`${gid}-${o.value}`} className="inline-flex items-center gap-2 text-base">
          <RRadio.Item
            id={`${gid}-${o.value}`}
            value={o.value}
            disabled={o.disabled}
            className={cn('flex size-[18px] items-center justify-center rounded-full border border-ring-control bg-field hover:border-slate data-[state=checked]:border-jade disabled:cursor-not-allowed disabled:opacity-60', focusRing)}
          >
            <RRadio.Indicator className="size-2.5 rounded-full bg-jade" />
          </RRadio.Item>
          {o.label}
        </label>
      ))}
    </RRadio.Root>
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };
export type SelectProps = {
  value?: string;
  onValueChange?: (v: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
  /** Compact text for the closed trigger (e.g. just the dial code); defaults to the option label. */
  triggerLabel?: (o: SelectOption) => string;
  /** Show a search box above the options. Defaults to on when there are more than SELECT_SEARCH_AFTER options. */
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
};

/** Translated labels for built-in control text; the app sets them once near the root. */
export type UiLabels = { search: string; noResults: string };
const UiLabelsContext = createContext<UiLabels>({ search: 'Search', noResults: 'No results' });
export function UiLabelsProvider({ labels, children }: { labels: UiLabels; children: ReactNode }) {
  return <UiLabelsContext.Provider value={labels}>{children}</UiLabelsContext.Provider>;
}

/** Long lists get a search box; short ones stay a plain menu. */
export const SELECT_SEARCH_AFTER = 8;

const selectTrigger = 'inline-flex h-[var(--k-ctl-h)] items-center justify-between gap-2 text-left';
const selectPanel = 'z-popover min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-menu bg-surface shadow-[0_0_0_1px_var(--k-ring),var(--k-shadow-overlay)]';
const selectItem = 'relative flex h-9 cursor-default items-center rounded-chip px-2 pr-7 text-base outline-none';

/** Single-select. Option values must be non-empty strings. */
export function Select(props: SelectProps) {
  const { options, searchable } = props;
  return (searchable ?? options.length > SELECT_SEARCH_AFTER) ? <SearchSelect {...props} /> : <MenuSelect {...props} />;
}

function MenuSelect({ options, placeholder, className, id, disabled, value, onValueChange, triggerLabel, ...rest }: SelectProps) {
  return (
    <RSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <RSelect.Trigger
        id={id}
        aria-label={rest['aria-label']}
        className={cn(fieldControl, selectTrigger, 'data-[placeholder]:text-fg-subtle', fullUnlessSized(className), className)}
      >
        <RSelect.Value placeholder={placeholder}>
          {(() => {
            const o = options.find((x) => x.value === value);
            return o ? (triggerLabel ? triggerLabel(o) : o.label) : undefined;
          })()}
        </RSelect.Value>
        <RSelect.Icon>
          <ChevronDownIcon size={14} className="text-fg-subtle" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content position="popper" sideOffset={4} className={cn(selectPanel, 'max-h-72')}>
          <RSelect.Viewport className="p-1">
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className={cn(selectItem, 'data-[disabled]:text-text-disabled data-[highlighted]:bg-seg-track')}
              >
                <RSelect.ItemText>{o.label}</RSelect.ItemText>
                <RSelect.ItemIndicator className="absolute right-2">
                  <CheckIcon size={14} className="text-jade-text" />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

/** The long-list form: same trigger, and a popover with a search box over the options (the shadcn combobox pattern). */
function SearchSelect({ options, placeholder, className, id, disabled, value, onValueChange, triggerLabel, searchPlaceholder, emptyText, ...rest }: SelectProps) {
  const labels = useContext(UiLabelsContext);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const current = options.find((o) => o.value === value);
  const visible = useMemo(() => {
    if (!query.trim()) return options;
    return options.map((o) => ({ o, s: fuzzyScore(query, o.label) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.o);
  }, [options, query]);

  const openChange = (next: boolean) => {
    setOpen(next);
    setQuery('');
    if (next) setActive(Math.max(0, options.findIndex((o) => o.value === value)));
  };
  const choose = (o: SelectOption | undefined) => {
    if (!o || o.disabled) return;
    onValueChange?.(o.value);
    openChange(false);
  };
  const move = (i: number) => {
    const n = Math.max(0, Math.min(visible.length - 1, i));
    setActive(n);
    listRef.current?.children[n]?.scrollIntoView({ block: 'nearest' });
  };
  // Open on the current choice, like a native select.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => listRef.current?.children[active]?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(id);
    // Only when opening; arrow keys scroll themselves.
  }, [open]);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(active - 1); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(visible.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(visible[active]); }
  };

  return (
    <RPopover.Root open={open && !disabled} onOpenChange={openChange}>
      <RPopover.Trigger asChild>
        <button
          type="button" id={id} role="combobox" aria-label={rest['aria-label']} aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined} disabled={disabled}
          data-placeholder={current ? undefined : ''}
          className={cn(fieldControl, selectTrigger, !current && 'text-fg-subtle', fullUnlessSized(className), className)}
        >
          <span className="min-w-0 truncate">{current ? (triggerLabel ? triggerLabel(current) : current.label) : placeholder}</span>
          <ChevronDownIcon size={14} className="shrink-0 text-fg-subtle" aria-hidden />
        </button>
      </RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content align="start" sideOffset={4} className={cn(selectPanel, 'flex max-h-80 w-max max-w-[min(24rem,calc(100vw-2rem))] min-w-[max(var(--radix-popover-trigger-width),12rem)] flex-col')}>
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-divider px-3">
            <SearchIcon size={14} className="shrink-0 text-fg-subtle" aria-hidden />
            <input
              autoFocus value={query} placeholder={searchPlaceholder ?? labels.search} aria-label={searchPlaceholder ?? labels.search} aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={visible[active] ? `${listId}-${visible[active]!.value}` : undefined}
              onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKey}
              className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-text-disabled"
            />
          </div>
          <ul ref={listRef} id={listId} role="listbox" aria-label={rest['aria-label']} className="min-h-0 flex-1 overflow-y-auto p-1">
            {visible.length === 0 && <li className="px-2 py-2 text-base text-fg-subtle">{emptyText ?? labels.noResults}</li>}
            {visible.map((o, i) => (
              <li
                key={o.value} id={`${listId}-${o.value}`} role="option" aria-selected={o.value === value} aria-disabled={o.disabled || undefined}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}
                className={cn(selectItem, i === active && 'bg-seg-track', o.disabled && 'text-text-disabled')}
              >
                <span className="truncate">{o.label}</span>
                {o.value === value && <CheckIcon size={14} className="absolute right-2 text-jade-text" aria-hidden />}
              </li>
            ))}
          </ul>
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

export type IconProps = { icon: IconComponent; size?: number; className?: string; label?: string };

/** lucide wrapper: decorative unless `label` is given. */
export function Icon({ icon: I, size = 16, className, label }: IconProps) {
  return <I size={size} className={cn('shrink-0', className)} aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} />;
}
