'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { Avatar, DropdownMenu, IconButton, AiAssistantIcon } from '@kasuwa/ui';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { OfflineIndicator } from '@/features/offline/indicator';
import { useAuth } from '@/lib/auth';
import { AgentStateMenu } from './agent-state';
import { isActive, useRailModel } from './sidebar';
import { ActionsTarget, BreadcrumbTarget } from './page-chrome';
import { ProgrammeChip } from './programme-switcher';
import { getCommands } from './registry/commands';
import { openSidePanel, useSidePanelStack } from './registry/side-panels';
import { useAccountItems } from './user-menu';

/** Opens the assistant panel with the same context the "Ask AI" command uses. */
function toggleAssistant(open: boolean) {
  if (open) return;
  const ask = getCommands().find((c) => c.id === 'ai.ask');
  if (ask) void ask.run({ tenant: null, push: () => undefined, close: () => undefined, openSidePanel, openPage: () => undefined });
  else openSidePanel('ai.chat', {});
}

function AccountButton() {
  const t = useTranslations('shell');
  const { state } = useAuth();
  const items = useAccountItems();
  const user = state.me?.user;
  return (
    <DropdownMenu
      align="end"
      items={items}
      trigger={<button type="button" aria-label={t('userMenu')} className="rounded-full md:hidden"><Avatar name={user?.name || user?.email || '?'} size="sm" /></button>}
    />
  );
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

export function Topbar({ tenant }: { tenant: string }) {
  const t = useTranslations('shell');
  const stack = useSidePanelStack();
  const aiOpen = stack[stack.length - 1]?.pageId === 'ai.chat';
  return (
    <header className="z-sticky flex h-11 shrink-0 items-center gap-3 border-b border-divider bg-surface pr-4 pl-3 md:pl-6">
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
          icon={<AiAssistantIcon size={17} />}
          onClick={() => toggleAssistant(aiOpen)}
          className={aiOpen ? '!size-8 !rounded-[8px] bg-jade-tint text-jade-text' : '!size-8 !rounded-[8px] text-fg-muted'}
        />
        <AccountButton />
      </header>
  );
}
