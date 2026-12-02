'use client';

import { useState, type ReactNode } from 'react';
import { CloseIcon, DropdownMenu, PlusIcon, cn } from '@kasuwa/ui';
import { Pill, relChip } from '@/features/relay/relay-ui';
import { TokenChip } from '../ws-ui';

/** Small pieces the AI settings pages share (settings-ai design). Tokens only; every variant is a full class list. */

/** The 16px card the design uses for a provider, a list or a side block: 20px by 24px padding, hairline ring. */
export const aiCard = 'flex min-w-0 flex-col gap-1 rounded-card bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--k-ring)]';
/** 32px quiet text button ("Add a tool", "Add server"). */
export const quietBtn =
  'inline-flex h-8 flex-none items-center justify-center gap-2 self-center whitespace-nowrap rounded-nav bg-transparent px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
/** Mono text used for tool names and variables. */
export const monoText = 'font-mono text-[12px] text-ink';
/** The two textareas (instructions, prompts, playbooks) share one field box. */
export const areaCls =
  'w-full min-w-0 resize-y rounded-nav bg-surface p-3 text-[14px] leading-[1.6] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate focus-visible:shadow-[inset_0_0_0_2px_var(--k-focus)] disabled:bg-surface-sunken disabled:text-slate';

/** The 3px-cornered tag ("Read", "Custom", "Same as me"): grey, or jade for the one that stands out. */
export function Tag({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'jade' }) {
  return <span className={cn('inline-flex h-6 flex-none items-center gap-1 justify-self-start whitespace-nowrap rounded-tag px-2 text-[12px] font-medium', tone === 'jade' ? 'bg-jade-tint text-jade-text' : 'bg-divider text-slate-strong')}>{children}</span>;
}

/** Smart in jade, Fast in the blue-violet tint. */
export function TierPill({ tier, children }: { tier: 'smart' | 'fast'; children: ReactNode }) {
  return tier === 'smart' ? <Pill tone="jade">{children}</Pill> : <Pill tone="neutral" className="bg-status-available-tint text-status-available-text">{children}</Pill>;
}

/** Dot and word: "Working" in jade, "Key needed" in champagne. */
export function StatusDot({ tone, children }: { tone: 'jade' | 'champagne' | 'slate'; children: ReactNode }) {
  const tones = { jade: ['bg-jade', 'text-jade-text'], champagne: ['bg-champagne', 'text-champagne-text'], slate: ['bg-text-disabled', 'text-slate'] } as const;
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold', tones[tone][1])}>
      <span aria-hidden className={cn('size-2 rounded-full', tones[tone][0])} />
      {children}
    </span>
  );
}

/** 12px tracked caps label of the side cards and lists. */
export const capsLabel = 'text-[12px] font-semibold tracking-[0.06em] text-slate uppercase';

/** Label and figure on one line, as in the "AI use" and "Last 7 days" cards. */
export function StatLine({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-3 py-1.5 text-[14px] tabular-nums', strong && 'mt-1 border-t border-divider pt-2.5 font-semibold')}>
      <span className={strong ? 'text-ink' : 'text-slate-strong'}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/**
 * Removable tokens plus an "Add" pill. With `options` the pill opens a menu of the values not yet chosen;
 * without, it turns into a small text box (Enter adds, Escape cancels).
 */
export function ChipEditor({ values, onChange, label, addLabel, removeLabel, options, placeholder, disabled }: {
  values: string[];
  onChange: (next: string[]) => void;
  label: (v: string) => string;
  addLabel: string;
  removeLabel: (v: string) => string;
  options?: string[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const left = (options ?? []).filter((o) => !values.includes(o));
  const commit = () => {
    const v = text.trim();
    if (v && !values.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...values, v]);
    setText('');
    setTyping(false);
  };
  const addPill = (
    <button type="button" disabled={disabled} onClick={options ? undefined : () => setTyping(true)} className={cn(relChip, '!h-7 !gap-1 !rounded-full !px-2.5 text-slate-strong')}>
      <PlusIcon size={12} aria-hidden />
      {addLabel}
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {values.map((v) => (
        <TokenChip key={v} onRemove={disabled ? undefined : () => onChange(values.filter((x) => x !== v))} removeLabel={removeLabel(v)}>{label(v)}</TokenChip>
      ))}
      {typing ? (
        <input
          autoFocus
          aria-label={addLabel}
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            if (e.key === 'Escape') { setText(''); setTyping(false); }
          }}
          className="h-7 w-44 rounded-full bg-surface px-3 text-[13px] text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:shadow-[inset_0_0_0_2px_var(--k-focus)]"
        />
      ) : options ? (
        left.length ? <DropdownMenu trigger={addPill} items={left.map((o) => ({ label: label(o), onSelect: () => onChange([...values, o]) }))} /> : null
      ) : (
        addPill
      )}
    </div>
  );
}

/** Round the close glyph of a row's remove button. */
export function RowRemove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="inline-flex size-6 flex-none items-center justify-center rounded-menu text-slate outline-none hover:bg-seg-track hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">
      <CloseIcon size={12} aria-hidden />
    </button>
  );
}
