'use client';

import { useTranslations } from 'next-intl';
import { Tag } from '@kasuwa/ui';

/** Shown on deal cards and record headers when the nightly scan flagged the opportunity as stuck in its stage. */
export function RottingBadge({ since }: { since?: string | null }) {
  const t = useTranslations('sales');
  return (
    <span title={since ? t('rotting.since', { date: new Date(since).toLocaleDateString() }) : undefined}>
      <Tag color="red">{t('rotting.label')}</Tag>
    </span>
  );
}
