'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { IconButton, AiAssistantIcon } from '@kasuwa/ui';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { OfflineIndicator } from '@/features/offline/indicator';
import { AgentStateMenu } from './agent-state';
import { isActive, useRailModel } from './sidebar';
import { ActionsTarget, BreadcrumbTarget } from './page-chrome';
import { ProgrammeChip } from './programme-switcher';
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

export function Topbar({ tenant }: { tenant: string }) {
  const t = useTranslations('shell');
  const stack = useSidePanelStack();
  const aiOpen = stack[stack.length - 1]?.pageId === 'ai.chat';
  return (
    <header className="k-rail-scope-sm z-sticky flex h-14 shrink-0 items-center gap-2 bg-surface pr-3 pl-3 md:h-11 md:gap-3 md:border-b md:border-divider md:pr-4 md:pl-6">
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
          className={aiOpen ? '!size-8 !rounded-[8px] bg-jade-tint text-jade-text max-md:!size-11 max-md:!rounded-[10px]' : '!size-8 !rounded-[8px] text-fg-muted max-md:!size-11 max-md:!rounded-[10px]'}
        />
      </header>
  );
}
