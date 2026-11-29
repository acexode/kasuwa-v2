'use client';

import { useQuery } from '@tanstack/react-query';
import { Coffee, Keyboard, Moon, Rows3, UserCheck, Timer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { cn, Skeleton, ExitIcon, MyWorkIcon, TransferIcon, WebchatIcon } from '@kasuwa/ui';
import { api, setTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { ListResponse, ObjectMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useTheme } from '@/lib/theme';
import { useLocale } from 'next-intl';
import { LOCALES, LOCALE_NAMES } from '@/i18n/config';
import { usePreferences, type Density } from '@/lib/preferences';
import { objectNavItems } from '@/navigation/records';
import { isThreePanePath, loadFolded, loadRail, resolveRailCollapsed, setAgentState, setRailCollapsed, useRailChoice } from '@/navigation/shell-prefs';
import '@/features';
import { useS4Shell } from '@/features/navigation/use-s4-shell';
import { CommandMenu } from './command-menu';
import { setHelpOpen, toggleCommandMenu } from './command-menu-state';
import { HelpOverlay } from './help-overlay';
import { ImpersonationBanner } from './impersonation-banner';
import { MobileNav } from './mobile-nav';
import { PageChromeProvider } from './page-chrome';
import { openProgrammeSwitcher, ProgrammeSheet } from './programme-switcher';
import { ShortcutTip } from './shortcut-tip';
import { BREAK_REASONS } from './agent-state';
import { useCommands, useCommandScope, type Command } from './registry/commands';
import { groupNav, registerNavItem, setNavSource, useNavState } from './registry/nav';
import { SidePanelHost } from './side-panel-host';
import { ShortcutHost, useShortcut } from './shortcuts';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';

// Built-in nav. Feature streams add theirs in features/<x>/register.ts.
let defaultsRegistered = false;
export function registerShellNav() {
  if (defaultsRegistered) return;
  defaultsRegistered = true;
  registerNavItem({ id: 'home', labelKey: 'nav.home', icon: 'today', href: (t) => `/${t}`, section: 'main', order: 0, match: 'exact', mobile: true });
  registerNavItem({ id: 'my-work', labelKey: 'nav.myWork', icon: MyWorkIcon, href: (t) => `/${t}/tasks`, section: 'main', order: 10, mobile: true });
  registerNavItem({ id: 'settings', labelKey: 'nav.settings', icon: 'settings-gear', href: (t) => `/${t}/settings`, section: 'workspace', order: 100 });
}

// Fallback so the sidebar is useful before/without the metadata API.
const FALLBACK_OBJECTS: Pick<ObjectMetadata, 'apiName' | 'labelPlural' | 'icon'>[] = [
  { apiName: 'person', labelPlural: 'Contacts', icon: 'user' },
  { apiName: 'company', labelPlural: 'Accounts', icon: 'building' },
  { apiName: 'opportunity', labelPlural: 'Opportunities', icon: 'opportunities' },
  { apiName: 'task', labelPlural: 'Tasks', icon: 'check-square' },
  { apiName: 'note', labelPlural: 'Notes', icon: 'note' },
];

function useObjectNav(tenant: string, enabled: boolean) {
  const q = useQuery({
    queryKey: qk(tenant, 'metadata', 'objects'),
    enabled,
    queryFn: () => api.get<ListResponse<ObjectMetadata>>('/metadata/objects'),
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    const objs = (Array.isArray(q.data?.data) ? q.data.data : undefined)?.filter((o) => o.isActive) ?? FALLBACK_OBJECTS;
    setNavSource('metadata', objectNavItems(objs));
  }, [q.data]);
}

function useShellCommands(tenant: string) {
  const t = useTranslations('shell.commands');
  const tn = useTranslations();
  const { setTheme } = useTheme();
  const { signOut } = useAuth();
  const { save, setLocale } = usePreferences();
  const locale = useLocale();
  const nav = useNavState();
  const list = useMemo<Command[]>(() => {
    const goto = groupNav(nav).flatMap((g) => g.items).map<Command>((i) => ({
      id: `nav.${i.id}`,
      label: t('goTo', { name: i.labelKey ? tn(i.labelKey) : (i.label ?? i.id) }),
      group: t('groupNavigate'),
      scope: 'global',
      keywords: ['go', 'open', 'navigate'],
      run: ({ push }) => push(i.href(tenant)),
    }));
    return [
      ...goto,
      { id: 'shell.theme.light', label: t('themeLight'), group: t('groupGeneral'), scope: 'global', keywords: ['theme', 'appearance'], run: () => setTheme('light') },
      { id: 'shell.theme.dark', label: t('themeDark'), group: t('groupGeneral'), scope: 'global', icon: Moon, keywords: ['theme', 'appearance'], run: () => setTheme('dark') },
      { id: 'shell.theme.system', label: t('themeSystem'), group: t('groupGeneral'), scope: 'global', keywords: ['theme', 'appearance'], run: () => setTheme('system') },
      { id: 'shell.programme', label: t('switchProgramme'), group: t('groupPreferences'), scope: 'global', icon: TransferIcon, shortcut: 'mod+o', keywords: ['workspace', 'room'], run: ({ close }) => { close(); openProgrammeSwitcher(); } },
      ...(['compact', 'default', 'comfortable'] as Density[]).map<Command>((d) => ({ id: `shell.density.${d}`, label: t('density', { name: t(`densities.${d}`) }), group: t('groupPreferences'), scope: 'global', icon: Rows3, keywords: ['density', 'rows', 'spacing'], run: () => void save({ density: d }) })),
      ...LOCALES.filter((l) => l !== locale).map<Command>((l) => ({ id: `shell.locale.${l}`, label: t('language', { name: LOCALE_NAMES[l] }), group: t('groupPreferences'), scope: 'global', icon: WebchatIcon, keywords: ['language', 'locale'], run: () => void setLocale(l) })),
      { id: 'agent.available', label: t('stateAvailable'), group: t('groupAgent'), scope: 'global', icon: UserCheck, keywords: ['agent', 'status', 'ready'], run: () => setAgentState(tenant, 'available') },
      { id: 'agent.wrap', label: t('stateWrap'), group: t('groupAgent'), scope: 'global', icon: Timer, keywords: ['agent', 'status', 'after call'], run: () => setAgentState(tenant, 'wrap') },
      { id: 'agent.break', label: t('stateBreak'), group: t('groupAgent'), scope: 'global', icon: Coffee, keywords: ['agent', 'status', 'lunch', 'prayer'], run: () => ({ id: 'agent.break', title: t('stateBreakTitle'), commands: BREAK_REASONS.map<Command>((r) => ({ id: `agent.break.${r}`, label: t(`reason.${r}`), scope: 'global', icon: Coffee, run: ({ close }) => { setAgentState(tenant, 'break', r); close(); } })) }) },
      { id: 'shell.shortcuts', label: t('shortcuts'), group: t('groupGeneral'), scope: 'global', icon: Keyboard, keywords: ['help', 'keys'], run: () => setHelpOpen(true) },
      { id: 'shell.signout', label: t('signOut'), group: t('groupGeneral'), scope: 'global', icon: ExitIcon, run: () => void signOut() },
    ];
  }, [nav, t, tn, tenant, setTheme, signOut, save, setLocale, locale]);
  useCommands(list);
}

export function AppShell({ tenant, children }: { tenant: string; children: ReactNode }) {
  const t = useTranslations('shell');
  const router = useRouter();
  const { state } = useAuth();
  const choice = useRailChoice();
  const [width, setWidth] = useState(1440);
  const pathname = usePathname();
  // The three-pane conversations screens are drawn with the 56px rail; a manual choice still wins.
  const collapsed = resolveRailCollapsed(choice, width, isThreePanePath(pathname));
  const toggleCollapsed = () => setRailCollapsed(!collapsed);
  registerShellNav();
  // Set during render so child queries (which fire in effects) always carry the right header.
  setTenant(tenant);

  useEffect(() => {
    loadRail();
    loadFolded();
    const onResize = () => setWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const authed = state.status === 'authenticated';
  const member = authed && state.me.memberships.some((m) => m.slug === tenant);

  useEffect(() => {
    if (state.status === 'anonymous') router.replace(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    if (state.status === 'authenticated' && !member) {
      const first = state.me.memberships[0];
      router.replace(first ? `/${first.slug}` : '/create-workspace');
    }
  }, [state, member, router]);

  useObjectNav(tenant, member);
  useS4Shell(member);
  const tsk = useTranslations('shell');
  useShellCommands(tenant);
  useCommandScope('global');
  useShortcut('mod+k', toggleCommandMenu, { description: t('shortcuts.openCommandMenu'), allowInInput: true });
  useShortcut('?', () => setHelpOpen(true), { description: t('shortcuts.showHelp') });
  useShortcut('mod+b', toggleCollapsed, { description: t('shortcuts.toggleSidebar') });
  useShortcut('mod+\\', toggleCollapsed, { description: t('shortcuts.toggleSidebar'), allowInInput: true });

  if (!member) {
    return (
      <div className="flex min-h-dvh" aria-busy>
        <div className="hidden w-60 shrink-0 flex-col gap-3 border-r border-border bg-bg-subtle p-3 md:flex">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-6 w-3/4" />
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-6 w-4/5" />
        </div>
        <div className="flex-1 p-6"><Skeleton className="h-6 w-48" /></div>
      </div>
    );
  }

  // Settings brings its own sidebar and in-page header on desktop, so the rail and top bar step aside there.
  // A record page owns the mobile chrome: its own header and action bar replace the app bar and the tab bar.
  const onRecord = new RegExp(`^/${tenant}/objects/[^/]+/(?!import$)[^/]+/?$`).test(pathname);
  const inSettings = pathname === `/${tenant}/settings` || pathname.startsWith(`/${tenant}/settings/`);
  return (
    <PageChromeProvider>
      <a href="#main" className="sr-only z-tooltip rounded-control bg-surface px-4 py-2 text-base font-semibold text-ink shadow-[var(--k-shadow-overlay)] focus:not-sr-only focus:fixed focus:top-3 focus:left-3">{tsk('skipToMain')}</a>
      <div className="flex h-dvh overflow-hidden bg-bg">
        <div className={inSettings ? 'contents md:hidden' : 'contents'}><Sidebar tenant={tenant} collapsed={collapsed} onToggle={toggleCollapsed} /></div>
        <div className="flex min-w-0 flex-1 flex-col">
          <ImpersonationBanner />
          <div className={cn(inSettings && 'md:hidden', onRecord && 'max-md:hidden')}><Topbar tenant={tenant} /></div>
          <main id="main" tabIndex={-1} className="min-h-0 outline-none flex-1 overflow-auto pb-[calc(74px+env(safe-area-inset-bottom))] md:pb-0 md:pr-[var(--k-dock-w,0px)]">{children}</main>
          {!onRecord && <MobileNav tenant={tenant} />}
        </div>
      </div>
      <CommandMenu />
      <HelpOverlay />
      <SidePanelHost />
      <ProgrammeSheet tenant={tenant} />
      <ShortcutTip />
      <ShortcutHost />
    </PageChromeProvider>
  );
}
