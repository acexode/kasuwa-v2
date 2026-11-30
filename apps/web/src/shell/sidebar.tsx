'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn, getIcon, IconButton, Tooltip, ChevronDownIcon, HelpIcon, KasuwaIcon, SearchIcon, SidebarIcon } from '@kasuwa/ui';
import { buildRail, hubContaining, type RailHub } from '@/navigation/hubs';
import { toggleHubFolded, useFoldedHubs } from '@/navigation/shell-prefs';
import { openCommandMenu, setHelpOpen } from './command-menu-state';
import { ProgrammeBlock } from './programme-switcher';
import { groupNav, useNavState, type NavItem } from './registry/nav';
import { UserMenu } from './user-menu';

export function useNavLabel() {
  const t = useTranslations();
  return (i: Pick<NavItem, 'label' | 'labelKey'>) => (i.labelKey ? t(i.labelKey) : (i.label ?? ''));
}

export function isActive(pathname: string, href: string, match: NavItem['match']) {
  if (match === 'exact') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The rail model for the current tenant, shared by the rail and the mobile More sheet. */
export function useRailModel(tenant: string) {
  const nav = useNavState();
  return buildRail(groupNav(nav), tenant);
}

const iconOf = (item: NavItem) => (typeof item.icon === 'function' ? item.icon : getIcon(item.icon as string | undefined));

/** Count pill: plain number normally; champagne pill with a dot when it needs action. Dot only in the collapsed rail. */
export function RailCount({ item, collapsed }: { item: NavItem; collapsed?: boolean }) {
  if (!item.badge) return null;
  if (item.attention) {
    return collapsed ? (
      <span aria-hidden className="absolute top-1 right-1 size-[7px] rounded-full bg-rail-attention-fg" />
    ) : (
      <span className="ml-auto inline-flex h-[18px] items-center gap-[5px] rounded-full bg-rail-attention-bg px-[7px] text-sm font-semibold text-rail-attention-fg tabular-nums">
        <span aria-hidden className="size-[5px] rounded-full bg-rail-attention-fg" />
        {item.badge}
      </span>
    );
  }
  return collapsed ? null : <span className="ml-auto text-sm text-fg-subtle tabular-nums">{item.badge}</span>;
}

function RailLink({ item, tenant, collapsed, current, onNavigate }: { item: NavItem; tenant: string; collapsed: boolean; current: boolean; onNavigate?: () => void }) {
  const label = useNavLabel()(item);
  const I = iconOf(item);
  const link = (
    <Link
      href={item.href(tenant)}
      onClick={onNavigate}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'relative flex h-[30px] items-center gap-2.5 rounded-menu px-2.5 text-md font-medium text-fg-muted outline-none transition-colors hover:bg-white/5 hover:text-fg focus-visible:ring-2 focus-visible:ring-jade-glow',
        current && 'bg-surface-active font-semibold text-fg',
        collapsed && 'size-9 justify-center px-0',
      )}
    >
      <I size={16} className="shrink-0" aria-hidden />
      {collapsed ? <span className="sr-only">{label}</span> : <span className="min-w-0 truncate">{label}</span>}
      <RailCount item={item} collapsed={collapsed} />
    </Link>
  );
  return collapsed ? <Tooltip content={label} side="right">{link}</Tooltip> : link;
}

const heading = 'flex h-[26px] w-full items-center gap-1.5 rounded-menu px-2.5 text-xs font-medium tracking-[0.12em] text-fg-subtle uppercase outline-none hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-jade-glow';

function HubGroup({ hub, tenant, collapsed, folded, isCurrent, label, onNavigate, onToggle }: { hub: RailHub; tenant: string; collapsed: boolean; folded: boolean; isCurrent: (i: NavItem) => boolean; label: string; onNavigate?: () => void; onToggle: () => void }) {
  const t = useTranslations('shell');
  const hasCurrent = hub.items.some(isCurrent);
  const links = hub.items.map((item) => <RailLink key={item.id} item={item} tenant={tenant} collapsed={collapsed} current={isCurrent(item)} onNavigate={onNavigate} />);
  if (collapsed) return <div role="group" aria-label={label} className="flex flex-col items-center gap-0.5 border-t border-rail-border pt-2">{links}</div>;
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-px">
      <button
        type="button"
        aria-expanded={!folded}
        aria-label={`${label}: ${folded ? t('expandGroup') : t('collapseGroup')}`}
        onClick={onToggle}
        className={cn(heading, 'mt-2.5', folded && hasCurrent && 'bg-surface-active text-fg')}
      >
        <span>{label}</span>
        {folded && hasCurrent && <span aria-hidden className="size-1.5 rounded-full bg-jade-glow" />}
        <ChevronDownIcon size={12} aria-hidden className={cn('ml-auto transition-transform', folded && '-rotate-90')} />
      </button>
      {!folded && links}
    </div>
  );
}

/** The rail's navigation body: pinned places, favourites, hubs, bottom group. Used by the rail and the More sheet. */
export function RailNav({ tenant, collapsed = false, onNavigate }: { tenant: string; collapsed?: boolean; onNavigate?: () => void }) {
  const t = useTranslations();
  const pathname = usePathname();
  const model = useRailModel(tenant);
  // Deepest match wins so a parent route does not light up beside its child.
  const all = [...model.pinned, ...model.favourites, ...model.hubs.flatMap((h) => h.items), ...model.bottom];
  const best = all
    .filter((i) => isActive(pathname, i.href(tenant), i.match))
    .sort((a, b) => b.href(tenant).length - a.href(tenant).length)[0];
  const isCurrent = (i: NavItem) => i === best;
  // Until the person folds something, only the hub holding the current page (else the first) stays open, as the design shows.
  const openHub = hubContaining(model, isCurrent) ?? model.hubs[0]?.id;
  const defaultFolded = model.hubs.filter((h) => h.id !== openHub).map((h) => h.id);
  const folded = useFoldedHubs(defaultFolded);
  const fav: RailHub[] = model.favourites.length ? [{ id: 'favourites', labelKey: 'shell.favourites', items: model.favourites }] : [];
  const nameOf = (h: RailHub) => (h.labelKey ? t(h.labelKey) : (h.label ?? ''));
  return (
    <>
      <nav aria-label={t('shell.pinned')} className={cn('flex flex-col gap-px', collapsed && 'items-center')}>
        {model.pinned.map((i) => <RailLink key={i.id} item={i} tenant={tenant} collapsed={collapsed} current={isCurrent(i)} onNavigate={onNavigate} />)}
      </nav>
      <nav aria-label={t('shell.primaryNav')} className={cn('flex min-h-0 flex-1 flex-col gap-px overflow-y-auto', collapsed && 'gap-2')}>
        {[...fav, ...model.hubs].map((h) => (
          <HubGroup key={h.id} hub={h} tenant={tenant} collapsed={collapsed} folded={folded.includes(h.id)} isCurrent={isCurrent} label={nameOf(h)} onNavigate={onNavigate} onToggle={() => toggleHubFolded(h.id, defaultFolded)} />
        ))}
      </nav>
      <nav aria-label={t('shell.more')} className={cn('flex flex-col gap-px border-t border-rail-border pt-2', collapsed && 'items-center')}>
        {model.bottom.map((i) => <RailLink key={i.id} item={i} tenant={tenant} collapsed={collapsed} current={isCurrent(i)} onNavigate={onNavigate} />)}
        <HelpLink collapsed={collapsed} onNavigate={onNavigate} />
      </nav>
    </>
  );
}

function HelpLink({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const t = useTranslations('shell');
  const btn = (
    <button
      type="button"
      onClick={() => { onNavigate?.(); setHelpOpen(true); }}
      className={cn('flex h-[30px] items-center gap-2.5 rounded-menu px-2.5 text-md font-medium text-fg-muted outline-none hover:bg-white/5 hover:text-fg focus-visible:ring-2 focus-visible:ring-jade-glow', collapsed && 'size-9 justify-center px-0')}
    >
      <HelpIcon size={16} aria-hidden />
      {collapsed ? <span className="sr-only">{t('help')}</span> : <span>{t('help')}</span>}
    </button>
  );
  return collapsed ? <Tooltip content={t('help')} side="right">{btn}</Tooltip> : btn;
}

export function Sidebar({ tenant, collapsed, onToggle }: { tenant: string; collapsed: boolean; onToggle: () => void }) {
  const t = useTranslations('shell');
  return (
    <aside
      aria-label={collapsed ? t('railCollapsed') : t('railLabel')}
      className={cn(
        'k-rail-scope z-sidebar hidden shrink-0 flex-col gap-2.5 border-r border-rail-border px-2.5 py-3 transition-[width] duration-[180ms] motion-reduce:transition-none md:flex',
        collapsed ? 'w-14' : 'w-[248px]',
      )}
    >
      <div className={cn('flex items-center gap-2 py-0.5 pr-1 pl-1.5', collapsed && 'flex-col px-0')}>
        <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-jade text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]"><KasuwaIcon size={14} /></span>
        {!collapsed && <span className="text-lg leading-[normal] font-semibold tracking-tight text-fg">Kasuwa</span>}
        <IconButton
          label={`${collapsed ? t('expandSidebar') : t('collapseSidebar')} (⌘\\)`}
          icon={collapsed ? <SidebarIcon size={16} /> : <SidebarIcon size={16} />}
          onClick={onToggle}
          className={cn('!size-7', collapsed ? 'mx-auto' : 'ml-auto')}
        />
      </div>
      <ProgrammeBlock tenant={tenant} collapsed={collapsed} />
      {collapsed ? (
        <Tooltip content={t('search')} side="right">
          <IconButton label={t('search')} icon={<SearchIcon size={16} />} onClick={openCommandMenu} className="mx-auto" />
        </Tooltip>
      ) : (
        <button
          type="button"
          onClick={openCommandMenu}
          aria-label={t('search')}
          className="flex h-8 items-center gap-2 rounded-menu bg-rail-card px-2.5 text-md text-fg-subtle shadow-[inset_0_0_0_1px_var(--k-rail-card-ring)] outline-none hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-jade-glow"
        >
          <SearchIcon size={15} aria-hidden />
          <span className="flex-1 text-left">{t('search')}</span>
          {/* One quiet chip reading ⌘K on every platform, exactly as app-shell 000 draws it. Ctrl+K still opens the menu on Windows. */}
          <span aria-hidden className="rounded-[5px] border border-rail-kbd-ring px-[5px] font-mono text-[11px] leading-4 text-rail-kbd-fg">
            ⌘K
          </span>
        </button>
      )}
      <RailNav tenant={tenant} collapsed={collapsed} />
      <UserMenu tenant={tenant} collapsed={collapsed} className={collapsed ? 'mx-auto' : undefined} />
    </aside>
  );
}
