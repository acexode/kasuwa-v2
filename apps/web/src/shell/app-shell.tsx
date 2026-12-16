'use client';

import { useQuery } from '@tanstack/react-query';
import { Coffee, Keyboard, Moon, Rows3, UserCheck, Timer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Card, cn, Skeleton, ExitIcon, MyWorkIcon, TransferIcon, WebchatIcon } from '@kasuwa/ui';
import { api, ApiError, setTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { isLiveMembership, type ListResponse, type ObjectMetadata } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { useTheme } from '@/lib/theme';
import { useLocale } from 'next-intl';
import { LOCALES, LOCALE_NAMES } from '@/i18n/config';
import { usePreferences, type Density } from '@/lib/preferences';
import { objectNavItems } from '@/navigation/records';
import { loadFolded, setAgentState } from '@/navigation/shell-prefs';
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
import { LabelledRail } from './labelled-rail';
import { Topbar } from './topbar';
import { loadTranslations, localizeObjects } from '@/features/objects/translate-meta';
import { useLabFlagsSync } from '@/features/settings/lab/use-lab-flag';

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
    queryFn: async () => {
      const r = await api.get<ListResponse<ObjectMetadata>>('/metadata/objects');
      return Array.isArray(r.data) ? { ...r, data: localizeObjects(r.data, await loadTranslations()) } : r;
    },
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
  const { state, refreshMe } = useAuth();
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const pathname = usePathname();
  registerShellNav();
  // Set during render so child queries (which fire in effects) always carry the right header.
  setTenant(tenant);

  // The 72px labelled rail never collapses (app frame rebuild); hub folding still applies inside More.
  useEffect(() => { loadFolded(); }, []);

  const authed = state.status === 'authenticated';
  const membership = authed ? state.me.memberships.find((m) => m.slug === tenant) : undefined;
  // A workspace that was deleted or suspended stays in the membership list but cannot be opened.
  const gone = !!membership && !isLiveMembership(membership);
  const member = !!membership && !gone;
  const nextLive = authed ? state.me.memberships.find(isLiveMembership) : undefined;

  useEffect(() => {
    if (state.status === 'anonymous') router.replace(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    if (state.status === 'authenticated' && !membership) router.replace(nextLive ? `/${nextLive.slug}` : '/create-workspace');
  }, [state, membership, nextLive, router]);

  useObjectNav(tenant, member);
  useLabFlagsSync(member);
  useS4Shell(member);
  const tsk = useTranslations('shell');
  useShellCommands(tenant);
  useCommandScope('global');
  useShortcut('mod+k', toggleCommandMenu, { description: t('shortcuts.openCommandMenu'), allowInInput: true });
  useShortcut('?', () => setHelpOpen(true), { description: t('shortcuts.showHelp') });

  const restore = async () => {
    setRestoring(true);
    setRestoreError(null);
    try {
      await api.post(`/tenants/${tenant}/restore`);
      await refreshMe();
      router.replace(`/${tenant}`);
    } catch (e) {
      // Only the owner can restore; the API answers 404 to everyone else.
      setRestoreError(e instanceof ApiError && e.status === 404 ? t('workspaceGone.ownerOnly') : t('workspaceGone.restoreFailed'));
    } finally { setRestoring(false); }
  };

  if (gone) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <Card className="flex max-w-[420px] flex-col gap-3 !p-6">
          <h1 className="m-0 text-xl font-semibold text-ink">{t('workspaceGone.title', { name: membership.name })}</h1>
          <p className="m-0 text-base text-slate">
            {membership.purgeAfter ? t('workspaceGone.bodyRestorable', { date: new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(membership.purgeAfter)) }) : t('workspaceGone.body')}
          </p>
          {restoreError && <p role="alert" className="m-0 text-base text-status-critical-text">{restoreError}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {membership.purgeAfter && <Button variant="primary" loading={restoring} onClick={() => void restore()}>{t('workspaceGone.restore')}</Button>}
            {nextLive && <Button variant={membership.purgeAfter ? 'secondary' : 'primary'} onClick={() => router.replace(`/${nextLive.slug}`)}>{t('workspaceGone.switch', { name: nextLive.name })}</Button>}
            <Button variant={nextLive || membership.purgeAfter ? 'secondary' : 'primary'} onClick={() => router.replace('/create-workspace')}>{t('createWorkspace')}</Button>
          </div>
        </Card>
      </main>
    );
  }

  if (!member) {
    return (
      <div className="flex min-h-dvh" aria-busy>
        <div className="hidden w-[72px] shrink-0 flex-col items-center gap-3 border-r border-rail-border bg-rail py-3 md:flex">
          <span className="size-9 rounded-[10px] bg-rail-card" />
          {[0, 1, 2, 3, 4].map((i) => <span key={i} className="h-14 w-16 rounded-[10px] bg-rail-card/50" />)}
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
      <div className="flex h-dvh overflow-hidden bg-canvas">
        {!inSettings && <LabelledRail tenant={tenant} />}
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
