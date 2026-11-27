'use client';

import { NotificationBell } from '@/features/notifications/notification-bell';
import { OfflineIndicator } from '@/features/offline/indicator';
import { ThemeSwitcher } from '@/lib/theme';
import { ActionsTarget, BreadcrumbTarget } from './page-chrome';

export function Topbar() {
  return (
    <header className="z-sticky flex h-10 shrink-0 items-center gap-3 border-b border-border bg-bg px-3">
      <BreadcrumbTarget className="min-w-0 flex-1 truncate" />
      <ActionsTarget className="flex shrink-0 items-center gap-2" />
      <OfflineIndicator />
      <NotificationBell />
      <ThemeSwitcher />
    </header>
  );
}
