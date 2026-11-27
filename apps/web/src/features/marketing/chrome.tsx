'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Banner } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useMk, type IntegrationStatus } from './hooks';

export const MARKETING_SECTIONS = ['segments', 'journeys', 'sequences', 'scoring', 'forms', 'pages', 'broadcasts', 'ab-tests', 'events', 'attribution'] as const;

/** Shared page frame: title, section links and the "consent is not configured" notice (marketing sends are blocked until it is). */
export function MarketingFrame({ title, section, children }: { title: string; section?: (typeof MARKETING_SECTIONS)[number]; children: ReactNode }) {
  const t = useTranslations('marketing');
  const { tenant } = useParams<{ tenant: string }>();
  const status = useMk<IntegrationStatus>('/marketing/status');
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('nav')}</span></BreadcrumbSlot>
      <nav aria-label={t('sections')} className="flex flex-wrap gap-1 text-sm">
        <Link href={`/${tenant}/marketing`} className={`rounded px-2 py-1 ${section ? 'text-fg-muted hover:bg-surface-hover' : 'bg-primary-subtle text-primary'}`}>{t('overview')}</Link>
        {MARKETING_SECTIONS.map((s) => (
          <Link key={s} href={`/${tenant}/marketing/${s}`} className={`rounded px-2 py-1 ${section === s ? 'bg-primary-subtle text-primary' : 'text-fg-muted hover:bg-surface-hover'}`}>{t(`section.${s}`)}</Link>
        ))}
      </nav>
      {status.data && !status.data.consentConfigured && <Banner tone="warning" title={t('consentOff.title')}>{t('consentOff.body')}</Banner>}
      <h1 className="text-xl font-semibold">{title}</h1>
      {children}
    </div>
  );
}
