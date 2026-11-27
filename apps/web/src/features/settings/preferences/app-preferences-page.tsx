'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, Field, Select, Switch } from '@kasuwa/ui';
import { usePreferences } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { createStore } from '@/shell/registry/store';

/**
 * USER LABS: opt-in per-user feature toggles. A feature registers one and reads it with `useUserLab(id)`.
 *   registerUserLab({ id: 'compact-timeline', labelKey: 'myfeature.lab.label', descriptionKey: 'myfeature.lab.hint' })
 */
export type UserLab = { id: string; labelKey: string; descriptionKey?: string };
const labs = createStore<ReadonlyMap<string, UserLab>>(new Map());
export const registerUserLab = (l: UserLab) => labs.set((m) => new Map(m).set(l.id, l));

export function useUserLab(id: string): boolean {
  return usePreferences().labs[id] === true;
}

/** Per-user app behaviour: where records open, labs, and shortcuts to account pages. */
export function AppPreferencesPage() {
  const t = useTranslations('appPreferences');
  const tr = useTranslations();
  const { tenant } = useParams<{ tenant: string }>();
  const prefs = usePreferences();
  const registered = [...labs.use().values()];
  const saved = () => notify.success(t('saved'));
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('records.title')}</h2>
        <Field label={t('records.openIn')} hint={t('records.openInHint')}>
          {(id) => (
            <Select id={id} value={prefs.openRecordsIn} onValueChange={(v) => void prefs.save({ openRecordsIn: v as 'panel' | 'page' }).then(saved)}
              options={[{ value: 'panel', label: t('records.panel') }, { value: 'page', label: t('records.page') }]} />
          )}
        </Field>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('labs.title')}</h2>
        <p className="text-sm text-fg-muted">{t('labs.hint')}</p>
        {registered.length === 0 && <p className="text-base text-fg-muted">{t('labs.empty')}</p>}
        {registered.map((l) => (
          <div key={l.id} className="flex items-start justify-between gap-3">
            <div>
              <div className="text-base font-medium">{tr(l.labelKey)}</div>
              {l.descriptionKey && <div className="text-sm text-fg-muted">{tr(l.descriptionKey)}</div>}
            </div>
            <Switch checked={prefs.labs[l.id] === true} aria-label={tr(l.labelKey)} onCheckedChange={(on) => void prefs.save({ labs: { [l.id]: on } }).then(saved)} />
          </div>
        ))}
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="font-semibold">{t('connect.title')}</h2>
        <ul className="flex flex-col gap-1">
          {(['accounts', 'notifications', 'sendingDomains'] as const).map((k) => {
            const path = { accounts: 'accounts', notifications: 'notifications', sendingDomains: 'sending-domains' }[k];
            return (
              <li key={k}><Link className="text-primary-fg hover:underline" href={`/${tenant}/settings/${path}`}>{t(`connect.${k}`)}</Link><span className="text-sm text-fg-muted"> · {t(`connect.${k}Hint`)}</span></li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
