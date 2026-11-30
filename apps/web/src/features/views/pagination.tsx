'use client';

import { useTranslations } from 'next-intl';
import { ChevronLeftIcon, ChevronRightIcon } from '@kasuwa/ui';
import { Segmented } from './index-ui';

export const PAGE_SIZES = [25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** Pure: the 1-based first/last row numbers and page count shown by the footer. Exported for tests. */
export function pageWindow(page: number, size: number, total: number): { from: number; to: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / size));
  if (total === 0) return { from: 0, to: 0, pages };
  const from = (Math.min(page, pages) - 1) * size + 1;
  return { from, to: Math.min(total, from + size - 1), pages };
}

const navBtn = 'relative flex size-8 shrink-0 items-center justify-center rounded-[10px] text-slate-strong outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent';

/** "Showing 1–25 of 64", rows per page, page n of m (record-index design). */
export function PaginationFooter({ page, size, total, onPage, onSize }: { page: number; size: PageSize; total: number; onPage: (p: number) => void; onSize: (s: PageSize) => void }) {
  const t = useTranslations('views');
  const { from, to, pages } = pageWindow(page, size, total);
  return (
    <div className="flex h-[52px] shrink-0 items-center gap-4 px-4 text-[13px] text-slate-strong max-sm:flex-wrap max-sm:h-auto max-sm:py-2" data-testid="pagination">
      <span className="tabular-nums" data-testid="row-count">
        {t('showing')} <span className="font-semibold text-ink">{from}–{to}</span> {t('ofTotal', { total })}
      </span>
      <span className="flex-1" />
      <span>{t('rowsPerPage')}</span>
      <Segmented<string> size={24} label={t('rowsPerPage')} value={String(size)} onChange={(v) => onSize(Number(v) as PageSize)} items={PAGE_SIZES.map((n) => ({ value: String(n), label: n }))} />
      <span className="tabular-nums" data-testid="page-label">{t('pageOf', { page: Math.min(page, pages), pages })}</span>
      <button type="button" aria-label={t('prevPage')} title={t('prevPage')} className={navBtn} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeftIcon size={18} strokeWidth={1.9} aria-hidden />
      </button>
      <button type="button" aria-label={t('nextPage')} title={t('nextPage')} className={navBtn} disabled={page >= pages} onClick={() => onPage(page + 1)}>
        <ChevronRightIcon size={18} strokeWidth={1.9} aria-hidden />
      </button>
    </div>
  );
}
