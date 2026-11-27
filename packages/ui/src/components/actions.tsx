'use client';

import * as RCheckbox from '@radix-ui/react-checkbox';
import * as RRadio from '@radix-ui/react-radio-group';
import * as RSelect from '@radix-ui/react-select';
import * as RSwitch from '@radix-ui/react-switch';
import { Check, ChevronDown, Minus, type LucideIcon } from 'lucide-react';
import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '../lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-fg-on-primary hover:bg-primary-hover',
  accent: 'bg-accent text-fg-on-accent hover:bg-accent-hover',
  secondary: 'bg-surface text-fg border border-border-strong hover:bg-surface-hover',
  ghost: 'text-fg-muted hover:bg-surface-active hover:text-fg',
  danger: 'bg-danger text-fg-on-primary hover:opacity-90',
};
const sizes: Record<ButtonSize, string> = { sm: 'h-6 px-2 text-sm', md: 'h-7 px-3 text-base', lg: 'h-8 px-4 text-md' };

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
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded font-medium whitespace-nowrap transition-colors select-none disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {leftIcon}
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
  const sq = { sm: 'size-6', md: 'size-7', lg: 'size-8' }[size];
  return (
    <Button ref={ref} variant={variant} size={size} aria-label={label} title={label} className={cn('!px-0', sq, className)} {...rest}>
      {icon}
    </Button>
  );
});

/** Adds w-full unless the caller sets its own width (we do not merge conflicting Tailwind classes). */
export const fullUnlessSized = (className?: string) => (className && /(^|\s)(w-|flex-1|size-)/.test(className) ? undefined : 'w-full');

export const fieldControl =
  'min-w-0 rounded border border-border-strong bg-surface px-2 text-base text-fg placeholder:text-fg-subtle hover:border-fg-subtle focus-visible:border-focus focus-visible:outline-1 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(fieldControl, 'h-7', fullUnlessSized(className), className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, rows = 3, ...rest },
  ref,
) {
  return <textarea ref={ref} rows={rows} className={cn(fieldControl, 'py-1.5', fullUnlessSized(className), className)} {...rest} />;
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
      <label htmlFor={id} className="text-sm font-medium text-fg-muted">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-fg-subtle">{hint}</p>
      ) : null}
    </div>
  );
}

export type CheckboxProps = Omit<RCheckbox.CheckboxProps, 'onChange'> & { label?: ReactNode };

export const Checkbox = forwardRef<HTMLButtonElement, CheckboxProps>(function Checkbox({ label, className, id, ...rest }, ref) {
  const gen = useId();
  const cid = id ?? gen;
  const box = (
    <RCheckbox.Root
      ref={ref}
      id={cid}
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-sm border border-border-strong bg-surface data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary disabled:opacity-50',
        className,
      )}
      {...rest}
    >
      <RCheckbox.Indicator className="text-fg-on-primary">
        <Check size={12} strokeWidth={3} className="in-data-[state=indeterminate]:hidden" />
        <Minus size={12} strokeWidth={3} className="hidden in-data-[state=indeterminate]:block" />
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
      className={cn('relative h-4 w-7 shrink-0 rounded-full bg-border-strong transition-colors data-[state=checked]:bg-primary disabled:opacity-50', className)}
      {...rest}
    >
      <RSwitch.Thumb className="block size-3 translate-x-0.5 rounded-full bg-surface shadow-sm transition-transform data-[state=checked]:translate-x-3.5" />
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
            className="flex size-4 items-center justify-center rounded-full border border-border-strong bg-surface data-[state=checked]:border-primary disabled:opacity-50"
          >
            <RRadio.Indicator className="size-2 rounded-full bg-primary" />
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
};

/** Single-select on Radix Select. Option values must be non-empty strings. */
export function Select({ options, placeholder, className, id, disabled, value, onValueChange, triggerLabel, ...rest }: SelectProps) {
  return (
    <RSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <RSelect.Trigger
        id={id}
        aria-label={rest['aria-label']}
        className={cn(fieldControl, 'inline-flex h-7 items-center justify-between gap-2 text-left data-[placeholder]:text-fg-subtle', fullUnlessSized(className), className)}
      >
        <RSelect.Value placeholder={placeholder}>
          {(() => {
            const o = options.find((x) => x.value === value);
            return o ? (triggerLabel ? triggerLabel(o) : o.label) : undefined;
          })()}
        </RSelect.Value>
        <RSelect.Icon>
          <ChevronDown size={14} className="text-fg-subtle" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content position="popper" sideOffset={4} className="z-popover max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-border bg-surface shadow-md">
          <RSelect.Viewport className="p-1">
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex h-7 cursor-default items-center rounded px-2 pr-7 text-base outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-active"
              >
                <RSelect.ItemText>{o.label}</RSelect.ItemText>
                <RSelect.ItemIndicator className="absolute right-2">
                  <Check size={12} />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

export type IconProps = { icon: LucideIcon; size?: number; className?: string; label?: string };

/** lucide wrapper: decorative unless `label` is given. */
export function Icon({ icon: I, size = 16, className, label }: IconProps) {
  return <I size={size} className={cn('shrink-0', className)} aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} />;
}
