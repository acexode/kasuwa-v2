'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';

const TABS = [['/evaluations', 'evaluations'], ['/scorecards', 'scorecards'], ['/calibrations', 'calibrations'], ['/disputes', 'disputes'], ['/sampling', 'sampling']] as const;

export function QaNav() {
  const t = useTranslations('qa.nav');
  const { tenant } = useParams<{ tenant: string }>();
  return (
    <nav className="flex flex-wrap gap-3 border-b border-border pb-2 text-sm" aria-label={t('label')}>
      {TABS.map(([p, k]) => <Link key={k} href={`/${tenant}/qa${p}`} className="text-primary hover:underline">{t(k)}</Link>)}
    </nav>
  );
}
