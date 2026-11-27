'use client';

import { useTranslations } from 'next-intl';
import { NotificationPreferencesPage } from '@/features/notifications/preferences-page';
import { BreadcrumbSlot } from '@/shell/page-chrome';

/** Settings chrome (breadcrumb, spacing) around the notification matrix, which belongs to the notifications feature. */
export function NotificationsSettingsPage() {
  const t = useTranslations('recordPage.notifications');
  return (
    <div className="p-4">
      <BreadcrumbSlot><span className="font-medium">{t('preferencesTitle')}</span></BreadcrumbSlot>
      <NotificationPreferencesPage />
    </div>
  );
}
