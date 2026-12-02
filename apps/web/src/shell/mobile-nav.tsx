'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, cn, getIcon, type MenuItem, MoreIcon, SearchIcon } from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import type { RailHub } from '@/navigation/hubs';
import { OfflineStatusLine } from '@/features/offline/status-line';
import { openCommandMenu, setHelpOpen } from './command-menu-state';
import { openProgrammeSwitcher } from './programme-switcher';
import { QuickCapture } from './quick-capture';
import type { NavItem } from './registry/nav';
import { isActive, RailCount, useNavLabel, useRailModel } from './sidebar';
import { useAccountItems } from './user-menu';

const iconOf = (item: NavItem) => (typeof item.icon === 'function' ? item.icon : getIcon(item.icon as string | undefined));
const HUB_ICONS: Record<string, string> = {
  favourites: 'pin', sales: 'opportunities', service: 'sms', marketing: 'broadcasts', 'contact-centre': 'conversations', insights: 'dashboards-hub', automation: 'workflows', records: 'grid',
};
/** One layer above the sheet so More stays tappable (tap again to close). */
const NAV_Z = 'z-[calc(var(--k-z-dialog)+1)]';
const SHEET_BOTTOM = 'bottom-[calc(74px+env(safe-area-inset-bottom))]';
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Under 768px: dark bottom bar (Today, Conversations, Search, My work, More); More opens the full-height sheet. */
export function MobileNav({ tenant }: { tenant: string }) {
  const t = useTranslations('shell');
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const label = useNavLabel();
  const model = useRailModel(tenant);
  const [today, inbox, work] = ['home', 'inbox', 'my-work'].map((id) => model.pinned.find((i) => i.id === id));
  const cell = 'flex h-14 flex-1 flex-col items-center justify-center gap-[3px] text-[11px] font-medium text-rail-text outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade-glow aria-[current=page]:font-semibold aria-[current=page]:text-white';
  const pill = (active: boolean) => cn('relative flex h-7 w-12 items-center justify-center rounded-full', active && 'bg-rail-active-bg shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)]');
  const icon = (I: ReturnType<typeof iconOf>, active: boolean, badge?: ReactNode) => (
    <span className={pill(active)}>
      <I size={19} className={active ? 'text-jade-glow' : undefined} aria-hidden />
      {badge}
    </span>
  );
  const link = (i: NavItem | undefined) => {
    if (!i) return null;
    const href = i.href(tenant);
    const active = !open && isActive(pathname, href, i.match);
    const I = iconOf(i);
    return (
      <Link key={i.id} href={href} aria-current={active ? 'page' : undefined} onClick={() => setOpen(false)} className={cell}>
        {icon(I, active, i.badge ? <span className="absolute -top-1 left-[58%] inline-flex h-4 items-center rounded-full bg-rail-attention-bg px-[5px] text-[10.5px] font-bold text-rail-attention-fg tabular-nums shadow-[0_0_0_2px_var(--k-rail)]">{i.badge}</span> : null)}
        {label(i)}
      </Link>
    );
  };
  return (
    <>
      <OfflineStatusLine className="fixed inset-x-0 bottom-[calc(74px+env(safe-area-inset-bottom))] z-sidebar md:hidden" />
      <nav aria-label={t('mobileNav')} className={cn('fixed inset-x-0 bottom-0 flex border-t border-rail-border bg-rail px-1 pt-1 pb-[calc(14px+env(safe-area-inset-bottom))] md:hidden', NAV_Z)}>
        {link(today)}
        {link(inbox)}
        <button type="button" className={cell} onClick={openCommandMenu}>{icon(SearchIcon, false)}{t('search')}</button>
        {link(work)}
        <button type="button" className={cell} aria-current={open ? 'page' : undefined} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {icon(MoreIcon, open)}{t('more')}
        </button>
      </nav>
      <QuickCapture tenant={tenant} />
      <MoreSheet tenant={tenant} open={open} onOpenChange={setOpen} />
    </>
  );
}

const ROW = 'flex min-h-16 items-center gap-3 px-4 py-2 text-ink shadow-[inset_0_-1px_0_var(--k-divider)] outline-none last:shadow-none focus-visible:bg-seg-track';

const Tile = ({ children }: { children?: ReactNode }) => (
  <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{children}</span>
);
const Text = ({ title, sub }: { title: string; sub?: string }) => (
  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
    <span className="truncate text-[15px] font-medium">{title}</span>
    {sub && <span className="truncate text-[13px] text-slate">{sub}</span>}
  </span>
);
const Chevron = () => <ChevronRightIcon size={16} className="shrink-0 text-slate" aria-hidden />;
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <>
    <div className="flex items-baseline justify-between px-4 pt-[18px] pb-2"><h2 className="m-0 text-xs font-semibold tracking-[0.08em] text-slate-strong uppercase">{title}</h2></div>
    <section aria-label={title} className="border-y border-ring bg-surface">{children}</section>
  </>
);

/** The account menu, flattened: submenus (theme, density, language) become a heading and their options. */
function renderAccount(items: MenuItem[], close: () => void) {
  return items.map((i, n) => {
    if ('type' in i) return null;
    const item = i as Exclude<MenuItem, { type: 'separator' } | { type: 'label'; label: string }>;
    if (item.children) {
      return (
        <div key={n} className="flex flex-col">
          <span className="px-4 pt-3 pb-1 text-xs font-semibold tracking-[0.08em] text-slate uppercase">{item.label}</span>
          {renderAccount(item.children, close)}
        </div>
      );
    }
    return (
      <button key={n} type="button" className={cn(ROW, 'min-h-14 w-full text-left')} onClick={() => { item.onSelect?.(); close(); }}>
        <Tile>{item.icon}</Tile><Text title={item.label} />
      </button>
    );
  });
}

function MoreSheet({ tenant, open, onOpenChange }: { tenant: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('shell');
  const tn = useTranslations();
  const label = useNavLabel();
  const pathname = usePathname();
  const model = useRailModel(tenant);
  const { state } = useAuth();
  const items = useAccountItems();
  const [q, setQ] = useState('');
  const [hubId, setHubId] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const user = state.me?.user;
  const ws = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const close = () => onOpenChange(false);

  // Escape closes; the sheet always reopens at the top level.
  useEffect(() => {
    if (!open) { setQ(''); setHubId(null); return; }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onOpenChange(false); };
    window.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  if (!open) return null;
  const needle = q.trim().toLowerCase();
  const nameOf = (h: RailHub) => (h.labelKey ? tn(h.labelKey) : (h.label ?? ''));
  const hubs = model.hubs.filter((h) => h.items.length > 0);
  const hub = hubId ? hubs.find((h) => h.id === hubId) : undefined;

  const pageRow = (i: NavItem, sub?: string) => {
    const I = iconOf(i);
    const href = i.href(tenant);
    return (
      <Link key={i.id} href={href} onClick={close} aria-current={isActive(pathname, href, i.match) ? 'page' : undefined} className={cn(ROW, 'aria-[current=page]:bg-jade-tint')}>
        <Tile><I size={19} aria-hidden /></Tile><Text title={label(i)} sub={sub} /><RailCount item={{ ...i, attention: false }} /><Chevron />
      </Link>
    );
  };
  const hubRow = (h: RailHub) => {
    const I = getIcon(HUB_ICONS[h.id]);
    return (
      <button key={h.id} type="button" onClick={() => setHubId(h.id)} className={cn(ROW, 'w-full text-left')}>
        <Tile><I size={19} aria-hidden /></Tile><Text title={nameOf(h)} sub={h.items.map(label).join(' · ')} /><Chevron />
      </button>
    );
  };
  const Help = getIcon('help');

  let body: ReactNode;
  if (needle) {
    const hits = [...model.favourites, ...hubs.flatMap((h) => h.items), ...model.bottom].filter((i, n, all) => label(i).toLowerCase().includes(needle) && all.findIndex((j) => j.id === i.id) === n);
    body = <Section title={t('search')}>{hits.map((i) => pageRow(i))}</Section>;
  } else if (hub) {
    body = <Section title={nameOf(hub)}>{hub.items.map((i) => pageRow(i))}</Section>;
  } else {
    body = (
      <>
        {model.favourites.length > 0 && <Section title={t('favourites')}>{model.favourites.map((i) => pageRow(i))}</Section>}
        <Section title={t('hubsHeading')}>{hubs.map(hubRow)}</Section>
        <Section title={t('youHeading')}>
          <button type="button" onClick={() => { close(); openProgrammeSwitcher(); }} className={cn(ROW, 'w-full text-left')}>
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-rail text-xs font-bold text-rail-text-strong">{initials(ws)}</span>
            <Text title={ws} sub={t('switchWorkspace')} /><Chevron />
          </button>
          {model.bottom.map((i) => pageRow(i, i.id === 'settings' ? t('settingsHint') : undefined))}
          <button type="button" onClick={() => { close(); setHelpOpen(true); }} className={cn(ROW, 'min-h-14 w-full text-left')}>
            <Tile><Help size={19} aria-hidden /></Tile><Text title={t('helpShortcuts')} /><Chevron />
          </button>
        </Section>
        <Section title={t('accountHeading')}>
          <div className={cn(ROW, 'min-h-14')}><Text title={user?.name || user?.email || ''} sub={user?.name ? user.email : undefined} /></div>
          {renderAccount(items, close)}
        </Section>
        <div className="h-4" />
      </>
    );
  }

  return (
    <>
      <div aria-hidden onClick={close} className="fixed inset-0 z-dialog bg-[var(--k-overlay)] md:hidden" />
      <div
        ref={panel}
        role="dialog"
        aria-label={t('more')}
        tabIndex={-1}
        className={cn('fixed inset-x-0 top-[calc(8px+env(safe-area-inset-top))] z-dialog flex flex-col overflow-hidden rounded-t-[18px] bg-canvas text-ink shadow-[0_-1px_0_var(--k-ring)] outline-none md:hidden', SHEET_BOTTOM)}
      >
        <div className="flex shrink-0 flex-col border-b border-ring bg-surface pb-2.5">
          <span aria-hidden className="mt-2 mb-1 h-1 w-9 self-center rounded-sm bg-ring-control" />
          <div className="flex items-center justify-between pr-1 pl-4">
            <div className="flex min-w-0 items-center gap-1">
              {hub && !needle && (
                <button type="button" aria-label={t('backToMore')} onClick={() => setHubId(null)} className="-ml-3 flex size-11 items-center justify-center rounded-[10px] text-slate-strong"><ChevronLeftIcon size={20} aria-hidden /></button>
              )}
              <h2 className="m-0 truncate text-xl font-semibold tracking-[-0.01em]">{hub && !needle ? nameOf(hub) : t('more')}</h2>
            </div>
            <button type="button" aria-label={t('closeMore')} onClick={close} className="flex size-11 shrink-0 items-center justify-center rounded-[10px] text-slate-strong"><CloseIcon size={20} aria-hidden /></button>
          </div>
          <div className="px-4 py-1">
            <label className="flex h-12 items-center gap-2.5 rounded-[10px] bg-surface-sunken px-3 text-[15.5px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring)]">
              <SearchIcon size={18} aria-hidden />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('findPage')} aria-label={t('findPage')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
            </label>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      </div>
    </>
  );
}
