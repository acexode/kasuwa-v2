'use client';

import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Card, KbdShortcut } from '@kasuwa/ui';
import { useAuth } from '@/lib/auth';
import { openCommandMenu } from '@/shell/command-menu-state';
import { BreadcrumbSlot } from '@/shell/page-chrome';

/** Placeholder landing page; S4 (dashboards) will take over `/[tenant]`. */
export function HomePage() {
  const t = useTranslations('home');
  const { state } = useAuth();
  const name = state.me?.user.name?.split(' ')[0];
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-2xl font-semibold">{name ? t('greeting', { name }) : t('greetingAnon')}</h1>
      <Card className="flex flex-col gap-3">
        <p className="text-base text-fg-muted">{t('hint')}</p>
        <div>
          <Button leftIcon={<Search size={14} />} onClick={openCommandMenu}>
            {t('openMenu')} <KbdShortcut combo="mod+k" />
          </Button>
        </div>
      </Card>
    </div>
  );
}
