'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card, Input, Tag } from '@kasuwa/ui';
import { MarketingFrame, MARKETING_SECTIONS } from './chrome';
import { useMk, type IntegrationStatus } from './hooks';

export function MarketingHubPage() {
  const t = useTranslations('marketing');
  const { tenant } = useParams<{ tenant: string }>();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const site = useMk<{ siteKey: string; snippet: string }>('/marketing/tracking/site');
  return (
    <MarketingFrame title={t('title')}>
      <p className="text-sm text-fg-muted">{t('intro')}</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {MARKETING_SECTIONS.map((s) => (
          <li key={s}>
            <Link href={`/${tenant}/marketing/${s}`} className="block h-full">
              <Card className="h-full transition-colors hover:bg-surface-hover"><h2 className="text-md font-semibold">{t(`section.${s}`)}</h2><p className="text-sm text-fg-muted">{t(`blurb.${s}`)}</p></Card>
            </Link>
          </li>
        ))}
      </ul>
      <Card className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t('integrations')}</h2>
        <p className="flex items-center gap-2 text-sm"><Tag color={status.data?.consentConfigured ? 'green' : 'orange'}>{status.data?.consentConfigured ? t('on') : t('off')}</Tag>{t('consentLabel')}</p>
        <p className="flex items-center gap-2 text-sm"><Tag color={status.data?.channelsConfigured ? 'green' : 'orange'}>{status.data?.channelsConfigured ? t('on') : t('off')}</Tag>{t('channelsLabel')}</p>
      </Card>
      <Card className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t('tracking.title')}</h2>
        <p className="text-sm text-fg-muted">{t('tracking.intro')}</p>
        {site.data && <Input readOnly aria-label={t('tracking.snippet')} value={site.data.snippet} onFocus={(e) => e.currentTarget.select()} />}
      </Card>
    </MarketingFrame>
  );
}
