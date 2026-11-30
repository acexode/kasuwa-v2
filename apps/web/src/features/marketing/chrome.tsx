'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Banner } from '@kasuwa/ui';
import { PageHead } from '@/features/sales/page-head';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useMk, type IntegrationStatus } from './hooks';

export const MARKETING_SECTIONS = ['segments', 'journeys', 'sequences', 'scoring', 'forms', 'pages', 'broadcasts', 'ab-tests', 'events', 'attribution'] as const;

/** Shared page frame: the design's eyebrow and title, then the "consent is not configured" notice (marketing sends are blocked until it is). The section links live in the rail's Marketing hub. */
export function MarketingFrame({ title, section, children, actions, summary }: { title: string; section?: (typeof MARKETING_SECTIONS)[number]; children: ReactNode; actions?: ReactNode; summary?: ReactNode }) {
  const t = useTranslations('marketing');
  const status = useMk<IntegrationStatus>('/marketing/status');
  return (
    <div className="flex min-h-full flex-col bg-surface">
      <BreadcrumbSlot><span className="font-medium">{title}</span></BreadcrumbSlot>
      <PageHead eyebrow={`${t('nav').toUpperCase()}${section ? ` · ${t(`section.${section}`).toUpperCase()}` : ''}`} title={title} summary={summary} actions={actions} />
      <div className="flex flex-col gap-4 px-6 pb-8 max-sm:px-4">
        {status.data && !status.data.consentConfigured && <Banner tone="warning" title={t('consentOff.title')}>{t('consentOff.body')}</Banner>}
        {children}
      </div>
    </div>
  );
}
