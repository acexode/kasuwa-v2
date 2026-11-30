'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Dialog, Input } from '@kasuwa/ui';
import { usePreferences } from '@/lib/preferences';
import { useSettingsNav } from './nav/settings-shell';
import { registerAdminPage } from './workspace-pages';
import { useData } from './security/use-s1';

/** Registers the instance-admin link once the API says the user is one. Mounted by every settings page through `SettingsPage`. */
function useInstanceAdminNav() {
  const q = useData<{ isInstanceAdmin: boolean }>('/admin/access');
  const yes = q.data?.isInstanceAdmin === true;
  useEffect(() => {
    if (!yes) return;
    return registerAdminPage();
  }, [yes]);
}

export type Crumb = { label: string; href?: string };

/** Shared page chrome (Settings design): in-page breadcrumb, 32px title, one-line description, actions, then the content. */
export function SettingsPage({ title, description, crumbs, actions, children, wide, tabs, aside, crumb }: { title: string; description?: string; crumbs?: Crumb[]; actions?: ReactNode; children: ReactNode; wide?: boolean; tabs?: ReactNode; aside?: ReactNode; /** Shorter text for the last breadcrumb when the design's differs from the title. */ crumb?: string }) {
  const t = useTranslations('wsettings');
  const tr = useTranslations();
  const { tenant } = useParams<{ tenant: string }>();
  const nav = useSettingsNav();
  useInstanceAdminNav();
  const group = nav?.groups.find((g) => g.pages.some((p) => p.id === nav.current?.id));
  const home = !group && !crumbs && title === t('settings');
  const items: Crumb[] = home ? [{ label: title }] : [{ label: t('settings'), href: tenant ? `/${tenant}/settings` : undefined }, ...(group ? [{ label: tr(group.labelKey) }] : []), ...(crumbs ?? []), { label: crumb ?? title }];
  return (
    <div className="flex w-full flex-col gap-6 px-10 pb-24 pt-8 max-sm:px-4 max-sm:pb-10">
      <header className="flex flex-col gap-2">
        <nav aria-label={t('breadcrumb')} className="flex items-center gap-2 text-[13px] text-slate-strong">
          {items.map((c, i) => (
            <Fragment key={i}>
              {i > 0 && <span aria-hidden className="text-text-disabled">/</span>}
              {i === items.length - 1 ? <span aria-current="page" className="font-medium text-fg">{c.label}</span> : c.href ? <Link href={c.href} className="text-slate-strong no-underline hover:underline">{c.label}</Link> : <span>{c.label}</span>}
            </Fragment>
          ))}
        </nav>
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
            <h1 className="m-0 text-[32px] font-semibold leading-[1.15] tracking-[-0.025em] max-sm:text-2xl">{title}</h1>
            {description ? <p className="m-0 text-[14px] text-slate">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </div>
      </header>
      {tabs}
      {aside ? (
        <div className="grid grid-cols-[minmax(0,1fr)_296px] items-start gap-6 max-xl:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-5">{children}</div>
          <div className="flex min-w-0 flex-col gap-5">{aside}</div>
        </div>
      ) : (
        <div className={`flex flex-col gap-5 ${wide ? '' : 'max-w-3xl'}`}>{children}</div>
      )}
    </div>
  );
}

const CardCtx = createContext(false);

/** The white 16px card the You pages put their rows in. SettingsBlock rows inside it switch to the card layout. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <CardCtx.Provider value>
      <div className={`flex min-w-0 flex-col overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)] ${className ?? ''}`}>{children}</div>
    </CardCtx.Provider>
  );
}

/** A settings row from the design: title and explanation on the left, the controls on the right. */
export function SettingsBlock({ title, description, children, last, danger }: { title: string; description?: string; children: ReactNode; last?: boolean; danger?: boolean }) {
  const inCard = useContext(CardCtx);
  if (inCard) {
    // Inside a SettingsCard the rows are 24px-padded with a hairline between them, as in the You pages design.
    return (
      <section className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 first:border-t-0 max-md:grid-cols-1 max-md:gap-4">
        <div className="flex flex-col gap-1">
          <h2 className={`m-0 text-[14px] font-semibold ${danger ? 'text-status-critical-text' : ''}`}>{title}</h2>
          {description ? <p className="m-0 text-[13px] leading-normal text-slate">{description}</p> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </section>
    );
  }
  return (
    <section className={`grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-8 py-6 first:-mt-4 max-md:grid-cols-1 max-md:gap-4 ${danger ? 'mt-2 border-y border-divider pl-4 shadow-[inset_3px_0_0_var(--k-danger)]' : last ? '' : 'border-b border-divider'}`}>
      <div className="flex flex-col gap-1.5">
        <h2 className={`m-0 text-base font-semibold ${danger ? 'text-status-critical-text' : ''}`}>{title}</h2>
        {description ? <p className="m-0 text-[13.5px] leading-[1.55] text-slate">{description}</p> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </section>
  );
}

/** Older name for a titled group of controls; it now renders as a design row. */
export const SettingsSection = SettingsBlock;

/** Floating "Unsaved changes" pill that appears while a form is dirty. Save also answers to Cmd/Ctrl+S. */
export function SaveBar({ dirty, saving, onSave, onDiscard, summary }: { dirty: boolean; saving?: boolean; onSave: () => void; onDiscard: () => void; summary?: string }) {
  const t = useTranslations('wsettings');
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const { confirmLeave } = usePreferences();
  // App preferences > "Ask before leaving a page with unsaved changes".
  useEffect(() => {
    if (!dirty || !confirmLeave) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, confirmLeave]);
  useEffect(() => {
    if (!dirty) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dirty]);
  if (!dirty) return null;
  return (
    <div role="region" aria-label={t('unsaved')} className="sticky bottom-6 z-10 mx-auto flex w-fit max-w-full items-center gap-3 rounded-control bg-rail py-2.5 pl-4 pr-2.5 text-[13.5px] text-rail-text shadow-[var(--k-shadow-overlay)]">
      <span aria-hidden className="size-2 rounded-full bg-champagne" />
      <span className="font-semibold text-fg-on-primary">{t('unsaved')}</span>
      {summary ? <span className="max-sm:hidden">{summary}</span> : null}
      <button type="button" onClick={onDiscard} className="rounded-menu px-2.5 py-1.5 font-semibold text-rail-text-strong hover:bg-rail-active-bg">{t('discard')}</button>
      <Button variant="primary" loading={saving} onClick={onSave} className="!h-8 !rounded-menu">
        {t('save')}
        <span aria-hidden className="font-mono text-[11px] font-medium text-fg-on-primary/70">⌘S</span>
      </Button>
    </div>
  );
}

/** Destructive confirmation that makes the user retype a phrase (workspace address, object name). The button turns red on a match. */
export function TypeToConfirmDialog({ open, onOpenChange, title, description, phrase, confirmLabel, busy, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; phrase: string; confirmLabel: string; busy?: boolean; onConfirm: () => void;
}) {
  const t = useTranslations('wsettings');
  const [typed, setTyped] = useState('');
  useEffect(() => { if (!open) setTyped(''); }, [open]);
  const match = typed === phrase;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button variant={match ? 'confirm' : 'danger'} loading={busy} disabled={!match} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>{t('typeToConfirm', { phrase })}</span>
        <Input aria-label={t('typeToConfirmLabel')} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="font-mono" aria-invalid={typed.length > 0 && !match} />
      </label>
      <p className="m-0 mt-3 text-xs text-slate">{t('typeToConfirmHint')}</p>
    </Dialog>
  );
}
