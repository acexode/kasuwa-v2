'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';

/** Where each tab of the marketing family lives. Paths are relative to the workspace. */
export const MARKETING_TABS = [
  { key: 'segments', path: '/marketing/segments' },
  { key: 'journeys', path: '/marketing/journeys' },
  { key: 'broadcasts', path: '/marketing/broadcasts' },
  { key: 'sequences', path: '/marketing/sequences' },
  { key: 'forms', path: '/marketing/forms' },
  { key: 'events', path: '/marketing/events' },
  { key: 'abTests', path: '/marketing/ab-tests' },
  { key: 'attribution', path: '/marketing/attribution' },
] as const;

export type MarketingTab = (typeof MARKETING_TABS)[number]['key'];

/**
 * The strip above every marketing page: a "MARKETING" eyebrow and the tabs. It bleeds to the page edges
 * (the page's own 32px gutter and 24px top padding) the way the designs do.
 */
export function MarketingNav({ current }: { current?: MarketingTab }) {
  const t = useTranslations('mktA.nav');
  const pathname = usePathname();
  const tenant = getTenant();
  const active = current ?? MARKETING_TABS.find((tab) => pathname.startsWith(`/${tenant}${tab.path}`))?.key;
  return (
    <nav aria-label={t('label')} className="-mx-8 -mt-6 flex h-12 flex-none items-center gap-6 overflow-x-auto border-b border-ring bg-surface px-8 max-sm:-mx-4 max-sm:-mt-4 max-sm:px-4">
      <span className="text-[12px] font-semibold tracking-[0.06em] whitespace-nowrap text-slate uppercase">{t('eyebrow')}</span>
      {MARKETING_TABS.map((tab) => {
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

/** Short "2 min ago" / "12 Nov" stamp used in the list tables. */
export function stamp(iso: string | null | undefined, locale: string, ago: (n: number, unit: 'min' | 'h' | 'd') => string): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.max(0, Math.round(diff / 60_000));
  if (min < 60) return ago(Math.max(1, min), 'min');
  if (min < 24 * 60) return ago(Math.round(min / 60), 'h');
  if (min < 7 * 24 * 60) return ago(Math.round(min / 1440), 'd');
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}
