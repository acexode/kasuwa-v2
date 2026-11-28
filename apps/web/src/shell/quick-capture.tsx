'use client';

import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CloseIcon, cn, ContactsIcon, LeadsIcon, PinIcon, PlusIcon } from '@kasuwa/ui';
import { useOfflineLine } from '@/features/offline/status-line';
import { openSidePanel } from './registry/side-panels';

/** Where the + sits: Today, My work and record lists (not record pages, settings or conversations). */
export function showsQuickCapture(pathname: string, tenant: string) {
  const rest = pathname.replace(new RegExp(`^/${tenant}`), '').replace(/\/+$/, '');
  return rest === '' || rest === '/tasks' || /^\/objects\/[^/]+$/.test(rest);
}

const Tile = ({ children }: { children: ReactNode }) => (
  <span className="flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]">{children}</span>
);

/** The mobile + button and the capture sheet it opens. */
export function QuickCapture({ tenant }: { tenant: string }) {
  const t = useTranslations('shell.quick');
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const line = useOfflineLine().visible;

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!showsQuickCapture(pathname, tenant)) return null;
  const row = 'flex min-h-[68px] w-full items-center gap-3 px-4 py-2 text-left text-ink shadow-[inset_0_-1px_0_var(--k-divider)] outline-none last:shadow-none focus-visible:bg-seg-track';
  const entry = (icon: ReactNode, title: string, sub: string, run: () => void) => (
    <button type="button" className={row} onClick={() => { setOpen(false); run(); }}>
      <Tile>{icon}</Tile>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="truncate text-[15px] font-medium">{title}</span><span className="truncate text-[13px] text-slate">{sub}</span></span>
    </button>
  );
  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-label={t('label')}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={cn('fixed right-4 z-sidebar flex size-14 items-center justify-center rounded-2xl bg-jade text-white shadow-[0_0_0_1px_var(--k-ring),0_6px_16px_rgba(11,15,23,0.16)] outline-none focus-visible:ring-2 focus-visible:ring-jade-glow', line ? 'bottom-[calc(126px+env(safe-area-inset-bottom))]' : 'bottom-[calc(96px+env(safe-area-inset-bottom))]')}
      >
        <PlusIcon size={24} strokeWidth={2.4} aria-hidden />
      </button>
      {open && (
        <>
          <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-[calc(var(--k-z-dialog)+2)] bg-[var(--k-overlay)]" />
          <div
            ref={panel}
            role="dialog"
            aria-label={t('title')}
            tabIndex={-1}
            className={cn('fixed inset-x-0 bottom-0 z-[calc(var(--k-z-dialog)+2)] flex flex-col rounded-t-[18px] bg-surface pb-[env(safe-area-inset-bottom)] text-ink shadow-[0_-1px_0_var(--k-ring)] outline-none')}
          >
            <span aria-hidden className="mt-2 mb-1 h-1 w-9 self-center rounded-sm bg-ring-control" />
            <div className="flex items-center justify-between px-4 pt-1.5 pb-1">
              <span className="flex flex-col"><h2 className="m-0 text-lg font-semibold">{t('title')}</h2><span className="text-[12.5px] text-slate">{t('hint')}</span></span>
              <button type="button" aria-label={t('close')} onClick={() => setOpen(false)} className="flex size-11 shrink-0 items-center justify-center rounded-[10px] text-slate-strong"><CloseIcon size={20} aria-hidden /></button>
            </div>
            {entry(<LeadsIcon size={19} aria-hidden />, t('lead'), t('leadHint'), () => openSidePanel('actions.create', { object: 'lead' }))}
            {entry(<ContactsIcon size={19} aria-hidden />, t('contact'), t('contactHint'), () => openSidePanel('actions.create', { object: 'person' }))}
            {entry(<PinIcon size={19} aria-hidden />, t('visit'), t('visitHint'), () => router.push(`/${tenant}/map`))}
            <div className="h-3" />
          </div>
        </>
      )}
    </div>
  );
}
