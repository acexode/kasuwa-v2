'use client';

import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LinkTabs } from '../integrations/intg-ui';
import { useInstalledApps, useRegistrations } from './use-apps';

/** Installed, Marketplace and Developer: the three views of Apps. Marketplace is its own page. */
export function AppsTabs({ active }: { active: 'installed' | 'marketplace' | 'developer' }) {
  const t = useTranslations('intg.apps');
  const { tenant } = useParams<{ tenant: string }>();
  const installed = useInstalledApps();
  const regs = useRegistrations();
  return (
    <LinkTabs
      active={active}
      label={t('tabs.label')}
      tabs={[
        { key: 'installed', label: t('tabs.installed'), count: installed.data?.length, href: `/${tenant}/settings/apps` },
        { key: 'marketplace', label: t('tabs.marketplace'), href: `/${tenant}/marketplace` },
        { key: 'developer', label: t('tabs.developer'), count: regs.data?.length, href: `/${tenant}/settings/apps/developer` },
      ]}
    />
  );
}
