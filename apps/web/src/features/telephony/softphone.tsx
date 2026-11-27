'use client';

import { useTranslations } from 'next-intl';
import { Button, Skeleton } from '@kasuwa/ui';
import { openSidePanel } from '@/shell/registry/side-panels';
import { useGet } from './hooks';

type Console = { configured: boolean; url: string | null; mode: 'link' | 'embed' };

/** Opens the dialler console: a new tab, or the embedded side panel when the connection is set to `embed`. */
export function SoftphoneLauncher() {
  const t = useTranslations('telephony.softphone');
  const c = useGet<Console>('/telephony/console');
  if (c.isLoading) return <Skeleton className="h-8 w-28" />;
  if (!c.data?.configured || !c.data.url) return null;
  const { url, mode } = c.data;
  return (
    <Button variant="primary" onClick={() => (mode === 'embed' ? openSidePanel('telephony.softphone', { url }) : window.open(url, '_blank', 'noopener'))}>
      {t('open')}
    </Button>
  );
}
