'use client';

import { CircleAlert, GitMerge } from 'lucide-react';
import { CallIcon, getIcon, LockIcon, MoreIcon } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { RelChip } from '@/features/activities/linked-chips';
import { useFormat } from '@/lib/preferences';
import { focusComposer } from './composer';

const bar = 'mb-3 flex items-center gap-3 rounded-r-[10px] py-2.5 pl-3.5 pr-2.5 text-[14px] text-ink';

/** Deleted record: red-edged alert with one action, Restore. The page itself opens read-only. */
export function DeletedBanner({ singular, deletedAt, onRestore }: { singular: string; deletedAt?: string | null; onRestore: () => void }) {
  const t = useTranslations('recordPage.ws');
  const fmt = useFormat();
  return (
    <div role="alert" className={`${bar} shadow-[inset_2px_0_0_var(--k-danger),0_0_0_1px_var(--k-ring)]`}>
      <CircleAlert size={16} aria-hidden className="shrink-0 text-danger" />
      <span className="flex-1">{deletedAt ? t('deletedOn', { object: singular.toLowerCase(), when: fmt.date(deletedAt, 'medium') }) : t('deletedPlain', { object: singular.toLowerCase() })} {t('deletedReadOnly')}</span>
      <button type="button" onClick={onRestore} className="h-8 whitespace-nowrap rounded-[10px] border border-ring-control bg-surface px-3 text-[13.5px] font-medium text-ink hover:bg-seg-track">
        {t('restore', { object: singular.toLowerCase() })}
      </button>
    </div>
  );
}

/** A ticket that was merged into another one. */
export function MergedBanner({ singular, object, intoId }: { singular: string; object: string; intoId: string }) {
  const t = useTranslations('recordPage.ws');
  return (
    <div role="status" className={`${bar} shadow-[inset_2px_0_0_var(--k-warning),0_0_0_1px_var(--k-ring)]`}>
      <GitMerge size={16} aria-hidden className="shrink-0 text-slate-strong" />
      <span className="flex flex-1 flex-wrap items-center gap-1">{t('mergedInto', { object: singular.toLowerCase() })} <RelChip object={object} id={intoId} size="md" /></span>
    </div>
  );
}

/** The viewer may not open this record at all (403): say so, never reveal what it holds. */
export function RestrictedState({ singular, listHref }: { singular: string; listHref: string }) {
  const t = useTranslations('recordPage.ws');
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 px-6 py-24 text-center" role="alert">
      <span className="grid size-12 place-items-center rounded-card bg-surface-sunken text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><LockIcon size={20} aria-hidden /></span>
      <p className="text-base font-semibold text-ink">{t('restrictedTitle', { object: singular.toLowerCase() })}</p>
      <p className="text-sm text-slate">{t('restrictedHint')}</p>
      <Link href={listHref} className="mt-2 inline-flex h-8 items-center rounded-[10px] border border-ring-control px-3 text-[13.5px] font-medium text-ink hover:bg-seg-track">{t('backToList', { objects: singular })}</Link>
    </div>
  );
}

const sk = (cls: string) => <span className={`block bg-divider ${cls}`} />;

/** Loading skeleton drawn to the page's own geometry: header, three columns, timeline rows. */
export function RecordSkeleton() {
  return (
    <div className="flex flex-col" aria-busy data-testid="record-skeleton">
      <div className="border-b border-ring px-7 pb-[18px] pt-4 max-md:px-4">
        <div className="h-[26px]">{sk('h-2.5 w-20 rounded-[5px]')}</div>
        <div className="mt-1.5 flex items-center gap-4">
          <span className="size-12 rounded-full bg-divider" />
          <div className="flex flex-1 flex-col gap-2.5">{sk('h-6 w-80 max-w-full rounded-lg')}{sk('h-2.5 w-[520px] max-w-full rounded-[5px]')}</div>
          {sk('h-9 w-[130px] rounded-[10px] max-md:hidden')}{sk('size-9 rounded-[10px] max-md:hidden')}{sk('size-9 rounded-[10px] max-md:hidden')}
        </div>
      </div>
      <div className="grid grid-cols-[300px_minmax(0,1fr)_290px] items-start max-lg:grid-cols-1">
        <aside aria-label="Facts" className="border-r border-ring pb-6 pl-7 pr-6 pt-1 max-lg:hidden">
          {[70, 85, 50, 75, 60, 80].map((w, i) => <div key={i} className="flex flex-col gap-1.5 py-2">{sk('h-2 w-[60px] rounded-[5px]')}<span className="block h-2.5 rounded-[5px] bg-divider" style={{ width: `${w}%` }} /></div>)}
        </aside>
        <section aria-label="Activity" className="min-w-0 px-6 pb-6 pt-[18px] max-md:px-4">
          <div className="h-[120px] rounded-xl shadow-[inset_0_0_0_1px_var(--k-divider)]" />
          <div className="mt-[18px]">{sk('h-[30px] w-[420px] max-w-full rounded-[10px]')}</div>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="grid grid-cols-[34px_minmax(0,1fr)] gap-2 py-3">
              <span className="size-[26px] rounded-full bg-divider" />
              <div className="flex flex-col gap-2">{sk('h-2.5 w-3/5 rounded-[5px]')}{sk('h-2 w-4/5 rounded-[5px]')}</div>
            </div>
          ))}
        </section>
        <aside aria-label="Context" className="border-l border-ring px-6 pb-6 pt-1 max-lg:hidden">
          {[0, 1, 2].map((i) => <div key={i} className="flex flex-col gap-2 py-3.5">{sk('h-2.5 w-[120px] rounded-[5px]')}{sk('h-2 w-full rounded-[5px]')}{sk('h-2 w-3/4 rounded-[5px]')}</div>)}
        </aside>
      </div>
    </div>
  );
}

/** Mobile: Call, WhatsApp, Log and More pinned to the bottom of the screen. */
export function MobileActionBar({ canCall, canWhatsApp, onCall, onMore }: { canCall: boolean; canWhatsApp: boolean; onCall: () => void; onMore: () => void }) {
  const t = useTranslations('recordPage.ws');
  const cell = 'flex h-[60px] flex-1 flex-col items-center justify-center gap-1 rounded-[10px] text-[12.5px] font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-2 focus-visible:outline-jade-glow disabled:opacity-40';
  const Chat = getIcon('conversations');
  const Log = getIcon('log-activity');
  return (
    <div role="group" aria-label={t('actions.more')} className="fixed inset-x-0 bottom-0 z-sticky flex border-t border-ring bg-surface px-1 pt-0.5 pb-[calc(14px+env(safe-area-inset-bottom))] md:hidden">
      <button type="button" className={cell} disabled={!canCall} onClick={onCall}><CallIcon size={20} aria-hidden />{t('actions.call')}</button>
      <button type="button" className={cell} disabled={!canWhatsApp} onClick={() => focusComposer('whatsapp')}><Chat size={20} aria-hidden />{t('modes.whatsapp')}</button>
      <button type="button" className={cell} onClick={() => focusComposer('note')}><Log size={20} aria-hidden />{t('actions.logShort')}</button>
      <button type="button" className={cell} onClick={onMore}><MoreIcon size={20} aria-hidden />{t('actions.more')}</button>
    </div>
  );
}

export const useTenantSlug = () => useParams<{ tenant: string }>().tenant;
