'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyState, SettingsGearIcon, Skeleton, StoreIcon } from '@kasuwa/ui';
import { LoadError } from '@/shell/load-error';
import { relChip, relChipOn, relRowBtn, SearchBox, Surface } from '@/features/relay/relay-ui';
import { btnPrimary32, StatusDot, TypeChip, type Tone } from '@/features/channels/ch-ui';
import { SettingsPage } from '../chrome';
import { LetterMark } from '../integrations/intg-ui';
import { AppsTabs } from './apps-tabs';
import type { InstalledApp, Listing } from './types';
import { useInstalledApps, useMarketplace } from './use-apps';

/** Working / needs attention / failing, from the install status and the last health check. */
const stateOf = (a: InstalledApp): { tone: Tone; key: 'working' | 'attention' | 'failed' | 'busy' } => {
  if (a.status === 'failed') return { tone: 'bad', key: 'failed' };
  if (a.status !== 'installed') return { tone: 'off', key: 'busy' };
  if (a.health && !a.health.ok) return { tone: 'attention', key: 'attention' };
  return { tone: 'ok', key: 'working' };
};

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/[-_]/g, ' ');

function InstalledCard({ app, listing, tenant }: { app: InstalledApp; listing?: Listing; tenant: string }) {
  const t = useTranslations('intg.apps');
  const locale = useLocale();
  const st = stateOf(app);
  const reads = app.permissions?.objectAccess.filter((o) => o.actions.includes('read')).map((o) => titleCase(o.object)) ?? [];
  const writes = app.permissions?.objectAccess.filter((o) => o.actions.some((x) => x !== 'read')).map((o) => titleCase(o.object)) ?? [];
  const since = app.installedAt ? userDateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(app.installedAt)) : null;
  return (
    <Surface className="flex flex-col gap-3 p-6">
      <div className="flex items-start gap-3">
        <LetterMark name={app.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2.5 text-lg font-semibold">{app.name}<StatusDot tone={st.tone}>{t(`state.${st.key}`)}</StatusDot></span>
          <span className="truncate text-[13px] text-slate">{[listing?.author, t('version', { v: app.version }), since ? t('installedOn', { date: since }) : null].filter(Boolean).join(' · ')}</span>
        </div>
        <Link href={`/${tenant}/settings/apps/${app.id}`} aria-label={t('settingsOf', { name: app.name })} className={`${relRowBtn} no-underline`}><SettingsGearIcon size={16} />{t('settings')}</Link>
      </div>
      {app.error ? <p className="m-0 text-[14px] text-status-critical-text">{app.error}</p> : listing?.description ? <p className="m-0 text-[14px] leading-normal text-slate-strong">{listing.description}</p> : null}
      {(writes.length > 0 || reads.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {writes.length > 0 && <TypeChip className="h-7 !text-[13px]">{t('canChange', { list: writes.join(', ') })}</TypeChip>}
          {reads.length > 0 && <TypeChip className="h-7 !text-[13px]">{t('canRead', { list: reads.join(', ') })}</TypeChip>}
        </div>
      )}
      {app.health ? <span className="text-[12px] text-slate">{app.health.ok ? t('healthy') : t('unhealthy')}</span> : null}
    </Surface>
  );
}

function ListingCard({ l, tenant }: { l: Listing; tenant: string }) {
  const t = useTranslations('intg.apps');
  return (
    <Surface className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <LetterMark name={l.name} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[15px] font-semibold">{l.name}</span>
          <span className="truncate text-[13px] text-slate">{l.category ? titleCase(l.category) : t(`source.${l.source}`)}</span>
        </div>
      </div>
      <p className="m-0 line-clamp-2 min-h-10 text-[14px] leading-normal text-slate-strong">{l.description}</p>
      <div className="mt-auto flex items-center justify-between gap-3">
        <span className="text-[13px] text-slate">{l.source === 'bundled' ? t('source.bundled') : l.version ? t('version', { v: l.version }) : t('source.npm')}</span>
        <Link href={`/${tenant}/marketplace/${l.slug}`} aria-label={t('installApp', { name: l.name })} className={`${relRowBtn} no-underline`}>{t('install')}</Link>
      </div>
    </Surface>
  );
}

/** Settings → Apps: what is installed, then popular apps to add. */
export function InstalledAppsPage() {
  const t = useTranslations('intg.apps');
  const ta = useTranslations('apps');
  const { tenant } = useParams<{ tenant: string }>();
  const apps = useInstalledApps();
  const market = useMarketplace('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const listings = market.data ?? [];
  const bySlug = new Map(listings.map((l) => [l.slug, l]));
  const installedSlugs = new Set((apps.data ?? []).map((a) => a.slug));
  const categories = [...new Set(listings.map((l) => l.category).filter((c): c is string => !!c))];
  const shown = listings.filter((l) => !installedSlugs.has(l.slug) && (!cat || l.category === cat) && (!q.trim() || `${l.name} ${l.description}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <SettingsPage
      wide
      title={ta('title')}
      description={t('description')}
      actions={<Link href={`/${tenant}/marketplace`} className={`${btnPrimary32} !h-9 no-underline`}><StoreIcon size={16} />{ta('browse')}</Link>}
      tabs={<AppsTabs active="installed" />}
    >
      {apps.error ? <LoadError error={apps.error} onRetry={() => void apps.refetch()} /> : null}
      {apps.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {apps.data?.length === 0 ? (
        <EmptyState title={ta('empty.title')} description={ta('empty.description')} action={<Link href={`/${tenant}/marketplace`} className={`${btnPrimary32} no-underline`}>{ta('browse')}</Link>} />
      ) : null}
      {apps.data?.length ? (
        <ul className="m-0 grid list-none grid-cols-2 gap-5 p-0 max-xl:grid-cols-1">
          {apps.data.map((a) => <li key={a.id} className="flex min-w-0 flex-col [&>*]:flex-1"><InstalledCard app={a} listing={bySlug.get(a.slug)} tenant={tenant} /></li>)}
        </ul>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h2 className="m-0 min-w-0 flex-1 text-lg font-semibold">{t('popular')}</h2>
        <SearchBox value={q} onChange={setQ} placeholder={t('search')} />
      </div>
      {categories.length > 0 && (
        <div role="group" aria-label={t('categories')} className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={cat === ''} className={cat === '' ? relChipOn : relChip} onClick={() => setCat('')}>{t('all')}</button>
          {categories.map((c) => <button key={c} type="button" aria-pressed={cat === c} className={cat === c ? relChipOn : relChip} onClick={() => setCat(c)}>{titleCase(c)}</button>)}
        </div>
      )}
      {market.isPending ? <Skeleton className="h-32 w-full" /> : shown.length === 0 ? (
        <Surface className="p-6"><EmptyState title={t('noneToShow')} description={t('noneToShowHint')} /></Surface>
      ) : (
        <ul className="m-0 grid list-none grid-cols-3 gap-5 p-0 max-xl:grid-cols-2 max-md:grid-cols-1">
          {shown.map((l) => <li key={l.slug} className="flex min-w-0 flex-col [&>*]:flex-1"><ListingCard l={l} tenant={tenant} /></li>)}
        </ul>
      )}
    </SettingsPage>
  );
}
