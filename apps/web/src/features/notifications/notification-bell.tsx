'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, cn, EmptyState, IconButton, Popover, NotificationsIcon } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount, type AppNotification } from './use-notifications';

/** Resolves a notification's app-relative link under the current workspace. */
export const withTenant = (link: string | null, tenant: string | undefined): string | null =>
  !link ? null : link.startsWith('/') && tenant && !link.startsWith(`/${tenant}/`) ? `/${tenant}${link}` : link;

/** Topbar bell: unread badge and a panel with the latest notifications. */
export function NotificationBell({ enabled = true }: { enabled?: boolean }) {
  const t = useTranslations('recordPage.notifications');
  const fmt = useFormat();
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const q = useNotifications(enabled);
  const count = useUnreadCount(enabled);
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const [open, setOpen] = useState(false);
  const items = q.data?.data ?? [];
  const unread = count.data?.data.count ?? 0;

  const openItem = (n: AppNotification) => {
    if (!n.readAt) markRead.mutate([n.id]);
    const href = withTenant(n.link, tenant);
    setOpen(false);
    if (href) router.push(href);
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-96 max-w-[calc(100vw-1rem)] p-0"
      trigger={
        <span className="relative inline-flex">
          <IconButton size="sm" variant="ghost" label={unread ? t('bellUnread', { count: unread }) : t('bell')} icon={<NotificationsIcon size={18} strokeWidth={1.9} />} className="!size-9 !rounded-[10px] text-slate-strong max-md:!size-11 max-md:text-fg-muted" />
          {/* app frame: an 8px champagne dot, not a count; the count is in the label and the panel. */}
          {unread > 0 && <span aria-hidden className="pointer-events-none absolute top-2 right-2 size-2 max-md:top-3 max-md:right-3 max-md:size-[7px] rounded-full bg-champagne shadow-[0_0_0_2px_var(--k-surface)]" />}
        </span>
      }
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <strong className="text-sm">{t('title')}</strong>
        <Button size="sm" variant="ghost" disabled={!unread} onClick={() => markAll.mutate()}>{t('markAllRead')}</Button>
      </div>
      <ul className="max-h-96 overflow-y-auto" aria-label={t('title')}>
        {items.length === 0 && <li><EmptyState title={t('empty')} /></li>}
        {items.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => openItem(n)}
              className={cn('flex w-full flex-col gap-0.5 border-b border-border px-3 py-2 text-left hover:bg-surface-active', !n.readAt && 'bg-primary-subtle')}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                {!n.readAt && <span className="size-2 rounded-full bg-primary" aria-label={t('unread')} />}
                {n.title}
              </span>
              {n.body && <span className="truncate text-sm text-fg-muted">{n.body}</span>}
              <span className="text-xs text-fg-subtle">{fmt.relative(n.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-border px-3 py-2 text-right">
        <Link href={`/${tenant}/settings/notifications`} className="text-sm text-primary-fg hover:underline" onClick={() => setOpen(false)}>{t('preferences')}</Link>
      </div>
    </Popover>
  );
}
