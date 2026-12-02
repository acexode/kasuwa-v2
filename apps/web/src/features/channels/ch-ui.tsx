'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn, DropdownMenu, MoreIcon, type MenuItem } from '@kasuwa/ui';
import { relRowBtn } from '@/features/relay/relay-ui';

/**
 * Pieces the Channels settings pages share (settings-channels design). Colours are tokens only, sizes are the design's own.
 * `cn` does not resolve Tailwind conflicts, so every variant is a full class list.
 */

/** 32px primary button (card headers and toolbars). */
export const btnPrimary32 =
  'inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-jade px-3 text-md font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
/** 32px quiet text button in slate. */
export const btnGhost32 =
  'inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border-0 bg-transparent px-3 text-md font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
export const btnSecondary32 = relRowBtn;
export const btnGhost36 =
  'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border-0 bg-transparent px-3 text-md font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

/** Brand mark of a channel: the 40px rounded square with its letter. */
const MARKS: Record<string, { cls: string; glyph: string }> = {
  WHATSAPP: { cls: 'bg-ch-whatsapp', glyph: 'W' },
  EMAIL: { cls: 'bg-rail', glyph: '@' },
  SMS: { cls: 'bg-ch-sms', glyph: 'S' },
  VOICE: { cls: 'bg-ch-voice', glyph: '☎' },
  WEBCHAT: { cls: 'bg-jade', glyph: 'C' },
  USSD: { cls: 'bg-slate', glyph: '*' },
  MESSENGER: { cls: 'bg-ch-facebook', glyph: 'f' },
  INSTAGRAM: { cls: 'bg-ch-instagram', glyph: 'ig' },
  TELEGRAM: { cls: 'bg-ch-sms', glyph: 'T' },
};
export function ChannelMark({ kind, size = 40 }: { kind: string; size?: 28 | 40 }) {
  const m = MARKS[kind.toUpperCase()] ?? { cls: 'bg-ch-ussd', glyph: '#' };
  return <span aria-hidden className={cn('flex flex-none items-center justify-center rounded-[10px] font-bold text-white', m.cls, size === 40 ? 'size-10 text-lg' : 'size-7 text-[14px]')}>{m.glyph}</span>;
}

export type Tone = 'ok' | 'attention' | 'off' | 'bad';
const DOT: Record<Tone, { text: string; dot: string }> = {
  ok: { text: 'text-jade-deep', dot: 'bg-jade' },
  attention: { text: 'text-champagne-text', dot: 'bg-champagne' },
  off: { text: 'text-slate', dot: 'bg-text-disabled' },
  bad: { text: 'text-status-critical-text', dot: 'bg-status-critical' },
};
/** Eight-pixel dot and a 13px semibold label: "Working", "Needs attention", "Not set up". */
export function StatusDot({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[13px] font-semibold', DOT[tone].text)}>
      <span aria-hidden className={cn('size-2 rounded-full', DOT[tone].dot)} />
      {children}
    </span>
  );
}

/** Small grey fact chip of a table (type, delivery, source): square-ish 3px corners. */
export function TypeChip({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'jade'; className?: string }) {
  return <span className={cn('inline-flex h-6 flex-none items-center gap-1 justify-self-start rounded-tag px-2 text-[12px] font-medium whitespace-nowrap', tone === 'jade' ? 'bg-jade-tint font-semibold text-jade-deep' : 'bg-divider text-slate-strong', className)}>{children}</span>;
}

/** Sunken fact tile ("Quality rating / High"). */
export function InfoTile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-surface-sunken p-3">
      <span className="text-[12px] text-slate">{label}</span>
      <span className="truncate text-[14px] font-semibold tabular-nums">{children}</span>
    </div>
  );
}

/** Label left, value right: the rows of a channel card. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-[13px] tabular-nums">
      <span className="text-slate">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

/** Three-dot row menu (32px ghost). */
export function MoreMenu({ label, items }: { label: string; items: MenuItem[] }) {
  return (
    <DropdownMenu
      align="end"
      items={items}
      trigger={
        <button type="button" aria-label={label} title={label} className="relative flex size-8 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
          <MoreIcon size={18} />
        </button>
      }
    />
  );
}

/** Title block of a card with its actions at the right (16px semibold title, 13px slate hint). */
export function CardHead({ title, hint, actions }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
        <span className="text-lg font-semibold">{title}</span>
        {hint ? <span className="text-[13px] text-slate">{hint}</span> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** The champagne strip under the page header: a warning, a sentence and an action. */
export function NoteBar({ icon, children, action }: { icon: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-card bg-champagne-tint px-4 py-3 text-[13.5px] ring-1 ring-inset ring-champagne/30">
      <span className="flex-none text-champagne-text">{icon}</span>
      <span className="min-w-0 flex-1 text-slate-strong">{children}</span>
      {action}
    </div>
  );
}

export type EmailTab = 'domains' | 'topics' | 'suppression' | 'settings';
/** Tab strip shared by the email pages. Each tab is a page, so they are links; the active one gets the jade underline. */
export function EmailTabs({ tenant, active, label, tabs }: { tenant: string; active: EmailTab; label: string; tabs: { key: EmailTab; label: string; count?: number; href: string }[] }) {
  return (
    <nav aria-label={label} className="flex gap-6 overflow-x-auto border-b border-ring">
      {tabs.map((tab) => {
        const on = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={`/${tenant}/settings/${tab.href}`}
            aria-current={on ? 'page' : undefined}
            className={cn('inline-flex h-10 items-center gap-1.5 whitespace-nowrap text-[14px] no-underline outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}
          >
            {tab.label}
            {tab.count !== undefined && <span className="font-medium text-slate tabular-nums">{tab.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

export const fmt = (n: number | null | undefined, locale?: string) => (n === null || n === undefined ? '—' : userNumberFormat(locale).format(n));

/** "2 min ago" in the reader's language. */
export function timeAgo(iso: string | null | undefined, locale: string, now = Date.now()): string {
  if (!iso) return '—';
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  const abs = Math.abs(s);
  if (abs < 60) return rtf.format(s, "second");
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}

/** "28 Nov" */
export const shortDate = (iso: string | null | undefined, locale: string) => (iso ? userDateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso)) : '—');
