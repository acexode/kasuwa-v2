'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { cn, DropdownMenu, IconButton, AiAssistantIcon, AskAiIcon, SearchIcon } from '@kasuwa/ui';
import { setLowBandwidth, useLowBandwidth } from '@/features/offline/low-bandwidth';
import { useAuth } from '@/lib/auth';
import { openCommandMenu } from './command-menu-state';
import { useMinWidth } from './use-min-width';
import { useAccountItems } from './user-menu';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { OfflineIndicator } from '@/features/offline/indicator';
import { AgentStateMenu } from './agent-state';
import { isActive, useRailModel } from './sidebar';
import { ActionsTarget, BreadcrumbTarget } from './page-chrome';
import { ProgrammeChip, WorkspaceSwitcher } from './programme-switcher';
import { getCommands } from './registry/commands';
import { openSidePanel, useSidePanelStack } from './registry/side-panels';

/** Opens the assistant panel with the same context the "Ask AI" command uses. */
function toggleAssistant(open: boolean) {
  if (open) return;
  const ask = getCommands().find((c) => c.id === 'ai.ask');
  if (ask) void ask.run({ tenant: null, push: () => undefined, close: () => undefined, openSidePanel, openPage: () => undefined });
  else openSidePanel('ai.chat', {});
}

/** The hub that owns this page ("Sales" for Opportunities), shown as the first breadcrumb as the designs do. */
function HubCrumb({ tenant }: { tenant: string }) {
  const tn = useTranslations();
  const pathname = usePathname();
  const model = useRailModel(tenant);
  const items = model.hubs.flatMap((h) => h.items.map((i) => ({ i, h })));
  const best = items.filter(({ i }) => isActive(pathname, i.href(tenant), i.match)).sort((a, b) => b.i.href(tenant).length - a.i.href(tenant).length)[0];
  const hub = best?.h;
  const label = hub ? (hub.labelKey ? tn(hub.labelKey) : hub.label) : null;
  if (!label || hub?.id === 'records') return null;
  return <><span className="text-slate">{label}</span><span aria-hidden className="text-text-disabled">/</span></>;
}

/** Lite mode (the low-bandwidth setting): a 28x16 switch with its label. */
function LiteModeSwitch() {
  const t = useTranslations('shell');
  const on = useLowBandwidth();
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => setLowBandwidth(!on)} className="inline-flex h-8 shrink-0 items-center gap-2 rounded-[8px] pr-3 pl-2 text-[13px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus">
      <span aria-hidden className={cn('relative h-4 w-7 rounded-full transition-colors', on ? 'bg-jade' : 'bg-ring-control')}>
        <span className={cn('absolute top-0.5 left-0.5 size-3 rounded-full bg-white transition-transform', on && 'translate-x-3')} />
      </span>
      {t('liteMode')}
    </button>
  );
}

/** The person's initials; opens the account menu (theme, density, language, sign out). */
function AccountButton() {
  const t = useTranslations('shell');
  const { state } = useAuth();
  const items = useAccountItems();
  const user = state.me?.user;
  const name = user?.name || user?.email || '?';
  const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <DropdownMenu
      align="end"
      items={items}
      trigger={
        <button type="button" aria-haspopup="menu" aria-label={t('userMenu')} className="ml-1 flex size-8 shrink-0 items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {initials}
        </button>
      }
    />
  );
}

/**
 * Desktop top bar (app frame, Relay family rebuild): workspace switcher, a 480px search that opens ⌘K, then presence,
 * Lite mode, Ask AI, notifications and you. Page titles live in each page's own header, not here.
 */
function DesktopTopbar({ tenant, aiOpen }: { tenant: string; aiOpen: boolean }) {
  const t = useTranslations('shell');
  return (
    <header className="z-sticky flex h-14 shrink-0 items-center gap-3 border-b border-ring bg-surface pr-4 pl-5">
      <WorkspaceSwitcher tenant={tenant} />
      <button type="button" onClick={openCommandMenu} aria-label={t('search')} className="ml-3 flex h-9 min-w-[120px] flex-[0_1_480px] items-center gap-2 rounded-[10px] bg-surface-sunken pr-2 pl-3 text-left text-[14px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring)] outline-none hover:shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-visible:ring-2 focus-visible:ring-focus">
        <SearchIcon size={16} strokeWidth={2} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{t('searchPlaceholder')}</span>
        <span aria-hidden className="h-5 rounded-[3px] px-1.5 font-mono text-[12px] leading-5 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">⌘K</span>
      </button>
      <span className="flex-1" />
      <ActionsTarget className="flex shrink-0 items-center gap-2" />
      <AgentStateMenu tenant={tenant} pill />
      <LiteModeSwitch />
      <OfflineIndicator />
      <button
        type="button"
        aria-label={t('assistant')}
        title={t('assistant')}
        aria-pressed={aiOpen}
        onClick={() => toggleAssistant(aiOpen)}
        className={cn('flex size-9 shrink-0 items-center justify-center rounded-[10px] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus', aiOpen ? 'bg-jade-tint text-jade-text' : 'text-slate-strong')}
      >
        <AskAiIcon size={18} strokeWidth={1.9} aria-hidden />
      </button>
      <NotificationBell />
      <AccountButton />
    </header>
  );
}

export function Topbar({ tenant }: { tenant: string }) {
  const t = useTranslations('shell');
  const stack = useSidePanelStack();
  const aiOpen = stack[stack.length - 1]?.pageId === 'ai.chat';
  // md and up. Only one bar mounts, so the page-actions slot, bell and offline chip exist once.
  const desktop = useMinWidth(768);
  if (desktop) return <DesktopTopbar tenant={tenant} aiOpen={aiOpen} />;
  return (
    <>
    <header className="k-rail-scope-sm z-sticky flex h-14 shrink-0 items-center gap-2 bg-surface pr-3 pl-3 md:hidden">
        <ProgrammeChip tenant={tenant} />
        <div className="hidden min-w-0 flex-1 items-center gap-2 text-md md:flex"><HubCrumb tenant={tenant} /><BreadcrumbTarget className="min-w-0 truncate" /></div>
        <span className="flex-1 md:hidden" />
        <ActionsTarget className="flex shrink-0 items-center gap-2" />
        <span className="hidden md:inline-flex"><AgentStateMenu tenant={tenant} /></span>
        <span className="md:hidden"><AgentStateMenu tenant={tenant} compact /></span>
        <OfflineIndicator />
        <NotificationBell />
        <IconButton
          label={t('assistant')}
          aria-pressed={aiOpen}
          icon={<AiAssistantIcon size={17} className="max-md:size-[19px]" />}
          onClick={() => toggleAssistant(aiOpen)}
          className={aiOpen ? '!size-11 !rounded-[10px] bg-jade-tint text-jade-text' : '!size-11 !rounded-[10px] text-fg-muted'}
        />
      </header>
    </>
  );
}
