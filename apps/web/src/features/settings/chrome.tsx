'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Breadcrumb, Button, Dialog, Input } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { registerNavItem } from '@/shell/registry/nav';
import { useData } from './security/use-s1';

/** Registers the instance-admin link once the API says the user is one. Mounted by every settings page through `SettingsPage`. */
function useInstanceAdminNav() {
  const q = useData<{ isInstanceAdmin: boolean }>('/admin/access');
  const yes = q.data?.isInstanceAdmin === true;
  useEffect(() => {
    if (!yes) return;
    return registerNavItem({ id: 'settings.admin', labelKey: 'wsettings.nav.admin', icon: 'database', href: (t) => `/${t}/settings/admin`, section: 'settings', order: 900 });
  }, [yes]);
}

export type Crumb = { label: string; href?: string };

/** Shared page chrome: breadcrumbs in the top bar, a title with description, optional actions, then the content. */
export function SettingsPage({ title, description, crumbs, actions, children, wide }: { title: string; description?: string; crumbs?: Crumb[]; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  const t = useTranslations('wsettings');
  useInstanceAdminNav();
  return (
    <div className={`mx-auto flex flex-col gap-5 p-6 ${wide ? 'max-w-5xl' : 'max-w-3xl'}`}>
      <BreadcrumbSlot><Breadcrumb items={[{ label: t('settings') }, ...(crumbs ?? []), { label: title }]} /></BreadcrumbSlot>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{title}</h1>
          {description ? <p className="mt-1 text-sm text-fg-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** A titled group of controls with a short explanation. */
export function SettingsSection({ title, description, children, danger }: { title: string; description?: string; children: ReactNode; danger?: boolean }) {
  return (
    <section className={`flex flex-col gap-3 rounded-lg border bg-surface p-4 ${danger ? 'border-danger' : 'border-border'}`}>
      <div>
        <h2 className={`font-semibold ${danger ? 'text-danger' : ''}`}>{title}</h2>
        {description ? <p className="text-sm text-fg-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** Sticky bar that appears while a form has unsaved changes. */
export function SaveBar({ dirty, saving, onSave, onDiscard }: { dirty: boolean; saving?: boolean; onSave: () => void; onDiscard: () => void }) {
  const t = useTranslations('wsettings');
  if (!dirty) return null;
  return (
    <div role="region" aria-label={t('unsaved')} className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-2 shadow-md">
      <span className="text-sm text-fg-muted">{t('unsaved')}</span>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onDiscard}>{t('discard')}</Button>
        <Button variant="primary" loading={saving} onClick={onSave}>{t('save')}</Button>
      </div>
    </div>
  );
}

/** Destructive confirmation that makes the user retype a phrase (workspace address, object name). */
export function TypeToConfirmDialog({ open, onOpenChange, title, description, phrase, confirmLabel, busy, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; phrase: string; confirmLabel: string; busy?: boolean; onConfirm: () => void;
}) {
  const t = useTranslations('wsettings');
  const [typed, setTyped] = useState('');
  useEffect(() => { if (!open) setTyped(''); }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}
      footer={<Button variant="danger" loading={busy} disabled={typed !== phrase} onClick={onConfirm}>{confirmLabel}</Button>}>
      <label className="flex flex-col gap-1 text-sm">
        <span>{t('typeToConfirm', { phrase })}</span>
        <Input aria-label={t('typeToConfirmLabel')} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      </label>
    </Dialog>
  );
}
