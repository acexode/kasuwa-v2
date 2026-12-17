'use client';

import * as RAvatar from '@radix-ui/react-avatar';
import * as RScroll from '@radix-ui/react-scroll-area';
import * as RSeparator from '@radix-ui/react-separator';
import * as RTabs from '@radix-ui/react-tabs';
import { CloseIcon } from '../icons';
import { type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

/* ---------- Tag / Chip / Badge ---------- */
export type TagColor = 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'pink' | 'teal' | 'orange' | 'brown';
export const TAG_COLORS: TagColor[] = ['gray', 'green', 'amber', 'red', 'blue', 'purple', 'pink', 'teal', 'orange', 'brown'];

// Full class names so Tailwind can see them.
export const tagClass: Record<TagColor, string> = {
  gray: 'bg-tag-gray text-tag-gray-fg',
  green: 'bg-tag-green text-tag-green-fg',
  amber: 'bg-tag-amber text-tag-amber-fg',
  red: 'bg-tag-red text-tag-red-fg',
  blue: 'bg-tag-blue text-tag-blue-fg',
  purple: 'bg-tag-purple text-tag-purple-fg',
  pink: 'bg-tag-pink text-tag-pink-fg',
  teal: 'bg-tag-teal text-tag-teal-fg',
  orange: 'bg-tag-orange text-tag-orange-fg',
  brown: 'bg-tag-brown text-tag-brown-fg',
};

export type TagProps = { color?: TagColor; children: ReactNode; className?: string; onRemove?: () => void; removeLabel?: string; dot?: boolean };

/** Select-option tag. Colours come from the option's `color` in metadata. `dot` is the record-table form: a 24px semibold pill (record-index design). */
export function Tag({ color = 'gray', children, className, onRemove, removeLabel = 'Remove', dot }: TagProps) {
  return (
    <span className={cn('inline-flex max-w-full items-center', dot ? 'h-6 gap-1 rounded-full px-2 text-sm font-semibold tabular-nums' : 'h-5 gap-1 rounded-tag px-1.5 text-sm font-medium', tagClass[color], className)}>
      <span className="truncate">{children}</span>
      {onRemove && (
        <button type="button" aria-label={removeLabel} onClick={onRemove} className="rounded-sm opacity-70 hover:opacity-100">
          <CloseIcon size={11} />
        </button>
      )}
    </span>
  );
}

export type ChipProps = HTMLAttributes<HTMLElement> & { icon?: ReactNode; selected?: boolean; onClick?: () => void };

/** Pill-shaped; a button when onClick is given (filters, toggles). */
export function Chip({ icon, selected, onClick, className, children, ...rest }: ChipProps) {
  const cls = cn(
    'inline-flex h-[var(--k-chip-h)] items-center gap-1 rounded-full border px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
    selected ? 'border-marker-edge bg-jade-tint text-jade-text' : 'border-ring-control bg-surface text-slate-strong',
    onClick && 'hover:bg-seg-track',
    className,
  );
  if (onClick)
    return (
      <button type="button" aria-pressed={selected} onClick={onClick} className={cls} {...(rest as HTMLAttributes<HTMLButtonElement>)}>
        {icon}
        {children}
      </button>
    );
  return (
    <span className={cls} {...rest}>
      {icon}
      {children}
    </span>
  );
}

export type BadgeProps = { tone?: 'neutral' | 'primary' | 'accent' | 'danger'; children: ReactNode; className?: string };
const badgeTone = {
  neutral: 'bg-seg-track text-slate-strong',
  primary: 'bg-jade text-fg-on-primary',
  accent: 'bg-accent text-fg-on-accent',
  danger: 'bg-danger text-fg-on-primary',
};
/** Small count/status marker (unread counts, "new"). */
export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return (
    <span className={cn('inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums', badgeTone[tone], className)}>
      {children}
    </span>
  );
}

/* ---------- Avatar ---------- */
const avatarSize = { xs: 'size-5 text-xs', sm: 'size-6 text-xs', md: 'size-8 text-sm', lg: 'size-10 text-md' };
export type AvatarProps = { name: string; src?: string | null; size?: keyof typeof avatarSize; className?: string };

export function initials(name: string) {
  // Ignore "(…)" asides and leading punctuation so "Ngozi Eze (Lagos)" reads "NE", not "NL" or "N(".
  const stripped = name.replace(/\([^)]*\)?/g, ' ');
  const words = (stripped.trim() ? stripped : name).trim().split(/\s+/).filter(Boolean);
  const first = (w: string | undefined) => w?.match(/[\p{L}\p{N}]/u)?.[0] ?? '';
  const letters = words.map(first).filter(Boolean);
  return ((letters[0] ?? '') + (letters.length > 1 ? letters[letters.length - 1]! : '')).toUpperCase() || '?';
}

export function Avatar({ name, src, size = 'md', className }: AvatarProps) {
  return (
    <RAvatar.Root className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-jade-tint font-semibold text-jade-text', avatarSize[size], className)}>
      {src && <RAvatar.Image src={src} alt={name} className="size-full object-cover" />}
      <RAvatar.Fallback aria-label={name}>{initials(name)}</RAvatar.Fallback>
    </RAvatar.Root>
  );
}

export type AvatarGroupProps = { people: { name: string; src?: string | null }[]; max?: number; size?: AvatarProps['size'] };

export function AvatarGroup({ people, max = 3, size = 'sm' }: AvatarGroupProps) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span className="inline-flex -space-x-1.5">
      {shown.map((p) => (
        <Avatar key={p.name} {...p} size={size} className="ring-2 ring-surface" />
      ))}
      {extra > 0 && (
        <span className={cn('inline-flex items-center justify-center rounded-full bg-seg-track font-semibold text-slate-strong ring-2 ring-surface', avatarSize[size])}>
          +{extra}
        </span>
      )}
    </span>
  );
}

/* ---------- Layout ---------- */
export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-card bg-surface p-4 shadow-[var(--k-shadow-card)]', className)} {...rest} />;
}

export function Separator({ orientation = 'horizontal', className }: { orientation?: 'horizontal' | 'vertical'; className?: string }) {
  return (
    <RSeparator.Root
      orientation={orientation}
      decorative
      className={cn('shrink-0 bg-divider', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)}
    />
  );
}

export function ScrollArea({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <RScroll.Root className={cn('overflow-hidden', className)}>
      <RScroll.Viewport className="size-full">{children}</RScroll.Viewport>
      <RScroll.Scrollbar orientation="vertical" className="flex w-2 touch-none p-0.5 select-none">
        <RScroll.Thumb className="flex-1 rounded-full bg-ring-control" />
      </RScroll.Scrollbar>
    </RScroll.Root>
  );
}

/* ---------- Tabs ---------- */
export type TabItem = { value: string; label: ReactNode; content?: ReactNode; disabled?: boolean };
export type TabsProps = { items: TabItem[]; value?: string; defaultValue?: string; onValueChange?: (v: string) => void; className?: string };

export function Tabs({ items, className, ...rest }: TabsProps) {
  return (
    <RTabs.Root className={className} defaultValue={rest.value === undefined ? (rest.defaultValue ?? items[0]?.value) : undefined} {...rest}>
      <RTabs.List className="flex gap-1 border-b border-divider">
        {items.map((t) => (
          <RTabs.Trigger
            key={t.value}
            value={t.value}
            disabled={t.disabled}
            className="-mb-px h-[var(--k-ctl-h)] border-b-2 border-transparent px-3 text-base font-medium text-slate-strong hover:border-ring-control hover:text-ink focus-visible:rounded-chip focus-visible:outline-2 focus-visible:outline-focus data-[state=active]:border-jade data-[state=active]:font-semibold data-[state=active]:text-ink disabled:text-text-disabled disabled:hover:border-transparent"
          >
            {t.label}
          </RTabs.Trigger>
        ))}
      </RTabs.List>
      {items.map((t) =>
        t.content !== undefined ? (
          <RTabs.Content key={t.value} value={t.value} className="pt-3">
            {t.content}
          </RTabs.Content>
        ) : null,
      )}
    </RTabs.Root>
  );
}

/* ---------- Breadcrumb ---------- */
export type Crumb = { label: string; href?: string };
export type BreadcrumbProps = {
  items: Crumb[];
  /** Inject the framework link (e.g. next/link) so the kit stays router-agnostic. */
  linkComponent?: (props: { href: string; className?: string; children: ReactNode }) => ReactNode;
  navLabel?: string;
};

export function Breadcrumb({ items, linkComponent, navLabel = 'Breadcrumb' }: BreadcrumbProps) {
  const Link = linkComponent ?? (({ href, className, children }) => <a href={href} className={className}>{children}</a>);
  return (
    <nav aria-label={navLabel}>
      <ol className="flex items-center gap-2 text-md">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} className="flex items-center gap-2">
              {c.href && !last ? (
                <Link href={c.href} className="text-slate hover:text-ink hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={last ? 'font-semibold text-ink' : 'text-slate'}>
                  {c.label}
                </span>
              )}
              {!last && <span aria-hidden className="text-text-disabled">/</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/* ---------- KbdShortcut ---------- */
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Renders "mod+k" as ⌘K on macOS and Ctrl+K elsewhere. */
export function formatShortcut(combo: string, mac = isMac()): string[] {
  return combo.split('+').map((k) => {
    const key = k.trim().toLowerCase();
    if (key === 'mod') return mac ? '⌘' : 'Ctrl';
    if (key === 'shift') return mac ? '⇧' : 'Shift';
    if (key === 'alt') return mac ? '⌥' : 'Alt';
    if (key === 'enter') return '↵';
    if (key === 'esc' || key === 'escape') return 'Esc';
    return key.length === 1 ? key.toUpperCase() : key[0]!.toUpperCase() + key.slice(1);
  });
}

export function KbdShortcut({ combo, className }: { combo: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {formatShortcut(combo).map((k, i) => (
        <kbd key={i} className="inline-flex h-4 min-w-4 items-center justify-center rounded-chip border border-ring-control bg-surface-sunken px-1 font-mono text-xs text-slate">
          {k}
        </kbd>
      ))}
    </span>
  );
}

/** Key cap for a button's trailing shortcut hint. Fixed 20 px cap so a lone letter never shrinks to a clipped sliver. */
export function KbdChip({ children, tone = 'default', className }: { children: ReactNode; tone?: 'default' | 'onPrimary'; className?: string }) {
  return (
    <kbd
      aria-hidden
      className={cn(
        'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-[4px] px-1 font-mono text-[11px] leading-none font-medium whitespace-nowrap',
        tone === 'onPrimary' ? 'text-fg-on-primary/80 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.32)]' : 'text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
