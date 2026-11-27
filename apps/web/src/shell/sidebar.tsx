'use client';

import { Check, ChevronsUpDown, Languages, LogOut, PanelLeftClose, PanelLeftOpen, Plus, Search } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Avatar, Badge, cn, DropdownMenu, getIcon, IconButton, KbdShortcut, Tooltip, type MenuItem } from '@kasuwa/ui';
import { LOCALES, LOCALE_NAMES } from '@/i18n/config';
import { useAuth } from '@/lib/auth';
import { usePreferences } from '@/lib/preferences';
import { openCommandMenu } from './command-menu-state';
import { groupNav, useNavState, type NavItem } from './registry/nav';

export function useNavLabel() {
  const t = useTranslations();
  return (i: Pick<NavItem, 'label' | 'labelKey'>) => (i.labelKey ? t(i.labelKey) : (i.label ?? ''));
}

export function isActive(pathname: string, href: string, match: NavItem['match']) {
  if (match === 'exact') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Nav list shared by the desktop sidebar and the mobile drawer. */
export function NavList({ tenant, collapsed = false, onNavigate }: { tenant: string; collapsed?: boolean; onNavigate?: () => void }) {
  // Settings sub-pages live in the settings drawer (features/settings/nav); the sidebar keeps one "Settings" entry.
  const groups = groupNav(useNavState())
    .map((g) => ({ ...g, items: g.items.filter((i) => !/\/settings\/[^/]/.test(i.href(tenant))) }))
    .filter((g) => g.items.length > 0);
  const pathname = usePathname();
  const label = useNavLabel();
  const t = useTranslations();
  return (
    <nav aria-label={t('shell.primaryNav')} className="flex flex-col gap-3">
      {groups.map(({ section, items }) => (
        <div key={section.id} className="flex flex-col gap-0.5">
          {!collapsed && (section.labelKey || section.label) && (
            <div className="px-2 pb-0.5 text-xs font-medium text-fg-subtle uppercase">{section.labelKey ? t(section.labelKey) : section.label}</div>
          )}
          {items.map((item) => {
            const href = item.href(tenant);
            const active = isActive(pathname, href, item.match);
            const I = typeof item.icon === 'function' ? item.icon : getIcon(item.icon as string | undefined);
            const text = label(item);
            const link = (
              <Link
                key={item.id}
                href={href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-7 items-center gap-2 rounded px-2 text-base text-fg-muted hover:bg-surface-active hover:text-fg',
                  active && 'bg-primary-subtle font-medium text-primary-fg hover:bg-primary-subtle',
                  collapsed && 'justify-center px-0',
                )}
              >
                <I size={16} className="shrink-0" aria-hidden />
                {collapsed ? <span className="sr-only">{text}</span> : <span className="flex-1 truncate">{text}</span>}
                {!collapsed && item.badge ? <Badge tone="accent">{item.badge}</Badge> : null}
              </Link>
            );
            return collapsed ? (
              <Tooltip key={item.id} content={text} side="right">
                {link}
              </Tooltip>
            ) : (
              link
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export function TenantSwitcher({ tenant, collapsed }: { tenant: string; collapsed?: boolean }) {
  const { state } = useAuth();
  const t = useTranslations('shell');
  const router = useRouter();
  const memberships = state.me?.memberships ?? [];
  const current = memberships.find((m) => m.slug === tenant);
  const items: MenuItem[] = [
    { type: 'label', label: t('workspaces') },
    ...memberships.map<MenuItem>((m) => ({
      label: m.name,
      icon: m.slug === tenant ? <Check size={14} /> : <span className="size-3.5" />,
      onSelect: () => router.push(`/${m.slug}`),
    })),
    { type: 'separator' },
    { label: t('createWorkspace'), icon: <Plus size={14} />, onSelect: () => router.push('/create-workspace') },
  ];
  return (
    <DropdownMenu
      items={items}
      trigger={
        <button type="button" aria-label={t('switchWorkspace')} className={cn('flex h-9 min-w-0 items-center gap-2 rounded px-1.5 hover:bg-surface-active', collapsed ? 'justify-center' : 'w-full')}>
          <span className="flex size-6 shrink-0 items-center justify-center rounded bg-primary text-sm font-bold text-fg-on-primary" aria-hidden>
            {(current?.name ?? tenant).charAt(0).toUpperCase()}
          </span>
          {!collapsed && (
            <>
              <span className="flex-1 truncate text-left text-base font-semibold">{current?.name ?? tenant}</span>
              <ChevronsUpDown size={14} className="text-fg-subtle" aria-hidden />
            </>
          )}
        </button>
      }
    />
  );
}

export function UserMenu({ collapsed }: { collapsed?: boolean }) {
  const { state, signOut } = useAuth();
  const t = useTranslations('shell');
  const locale = useLocale();
  const { setLocale } = usePreferences();
  const user = state.me?.user;
  const name = user?.name || user?.email || '?';
  const items: MenuItem[] = [
    { type: 'label', label: user?.email ?? '' },
    {
      label: t('language'),
      icon: <Languages size={14} />,
      children: LOCALES.map<MenuItem>((l) => ({
        label: LOCALE_NAMES[l],
        icon: l === locale ? <Check size={14} /> : <span className="size-3.5" />,
        onSelect: () => void setLocale(l),
      })),
    },
    { type: 'separator' },
    { label: t('signOut'), icon: <LogOut size={14} />, onSelect: () => void signOut() },
  ];
  return (
    <DropdownMenu
      items={items}
      trigger={
        <button type="button" aria-label={t('userMenu')} className={cn('flex h-9 items-center gap-2 rounded px-1.5 hover:bg-surface-active', collapsed ? 'justify-center' : 'w-full')}>
          <Avatar name={name} size="sm" />
          {!collapsed && <span className="flex-1 truncate text-left text-base">{name}</span>}
        </button>
      }
    />
  );
}

export function Sidebar({ tenant, collapsed, onToggle }: { tenant: string; collapsed: boolean; onToggle: () => void }) {
  const t = useTranslations('shell');
  return (
    <aside
      className={cn('k-rail-scope z-sidebar hidden shrink-0 flex-col gap-2 border-r border-border bg-bg-subtle p-2 transition-[width] md:flex', collapsed ? 'w-12' : 'w-60')}
    >
      <TenantSwitcher tenant={tenant} collapsed={collapsed} />
      {collapsed ? (
        <Tooltip content={t('search')} side="right">
          <IconButton label={t('search')} icon={<Search size={16} />} onClick={openCommandMenu} className="mx-auto" />
        </Tooltip>
      ) : (
        <button
          type="button"
          onClick={openCommandMenu}
          className="flex h-7 items-center gap-2 rounded border border-border bg-surface px-2 text-base text-fg-subtle hover:border-border-strong"
        >
          <Search size={14} aria-hidden />
          <span className="flex-1 text-left">{t('search')}</span>
          <KbdShortcut combo="mod+k" />
        </button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        <NavList tenant={tenant} collapsed={collapsed} />
      </div>
      <UserMenu collapsed={collapsed} />
      <IconButton
        label={collapsed ? t('expandSidebar') : t('collapseSidebar')}
        icon={collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        onClick={onToggle}
        className={collapsed ? 'mx-auto' : 'self-start'}
      />
    </aside>
  );
}
