'use client';

import { useTranslations } from 'next-intl';

/** Shown instead of money figures while some currency has no stored rate to the chosen one, so a partial sum never passes for a total. */
export function NoRate({ from, to }: { from: string[]; to: string }) {
  const t = useTranslations('home.dash');
  return <p role="status" className="m-0 text-[14px] text-slate" data-testid="no-rate">{t('noRate', { from: from.join(', '), to })}</p>;
}
