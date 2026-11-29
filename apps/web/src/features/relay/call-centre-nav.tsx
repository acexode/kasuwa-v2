'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';

/** Where each tab of the call centre family lives. Paths are relative to the workspace. */
export const CALL_CENTRE_TABS = [
  { key: 'calls', path: '/calls' },
  { key: 'scripts', path: '/scripts' },
  { key: 'queues', path: '/queues' },
  { key: 'wallboard', path: '/wallboards' },
  { key: 'qa', path: '/qa' },
  { key: 'leaderboard', path: '/revenue/gamification' },
] as const;

export type CallCentreTab = (typeof CALL_CENTRE_TABS)[number]['key'];

/**
 * The strip above every call centre page: a "CALL CENTRE" eyebrow and the six tabs. It bleeds to the page edges
 * (the page's own 32px gutter and 24px top padding) the way the designs do.
 */
export function CallCentreNav({ current }: { current?: CallCentreTab }) {
  const t = useTranslations('callCentre.nav');
  const pathname = usePathname();
  const tenant = getTenant();
  const active = current ?? CALL_CENTRE_TABS.find((tab) => pathname.startsWith(`/${tenant}${tab.path}`))?.key;
  return (
    <nav aria-label={t('label')} className="-mx-8 -mt-6 flex h-12 flex-none items-center gap-6 overflow-x-auto border-b border-ring bg-surface px-8 max-sm:-mx-4 max-sm:-mt-4 max-sm:px-4">
      <span className="text-[12px] font-semibold tracking-[0.06em] whitespace-nowrap text-slate uppercase">{t('eyebrow')}</span>
      {CALL_CENTRE_TABS.map((tab) => {
        const on = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={`/${tenant}${tab.path}`}
            aria-current={on ? 'page' : undefined}
            className={cn('inline-flex h-12 items-center text-[14px] whitespace-nowrap no-underline outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong hover:text-ink')}
          >
            {t(tab.key)}
          </Link>
        );
      })}
    </nav>
  );
}
