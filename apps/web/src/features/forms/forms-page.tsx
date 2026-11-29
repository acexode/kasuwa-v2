'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CalendarIcon, CheckIcon, DropdownMenu, JourneysIcon, MoreIcon, PlusIcon, Skeleton, TemplatesIcon, WarningIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction } from '@/features/marketing/hooks';
import { BodyRow, FilterChip, HeadRow, Meter, Pill, RelayHeader, RelayPage, SearchBox, StatCards, Surface, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { FormTemplates } from './form-templates';

export { audienceOf, slugify } from './form-model';

type Row = {
  id: string; name: string; slug: string; status: string; type: 'lead_capture' | 'event' | 'survey'; views: number; submits: number; conversion: number | null;
  hosted: boolean; embedHosts: string[]; hasConsent: boolean; next: { kind: string; name: string }[];
};
type Overview = {
  days: number; forms: Row[];
  totals: { submissions: number; submissionsDelta: number | null; newContacts: number; matched: number; viewToSubmit: number | null; best: { name: string; conversion: number } | null; withoutConsent: number; withoutConsentForm: string | null };
};

const COLS = 'minmax(0,1.5fr) 140px 180px 88px 104px 128px minmax(0,1fr) 104px 40px';

export function FormsPage() {
  const t = useTranslations('mktB.forms');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const [days, setDays] = useState('30');
  const q = useMk<Overview>('/marketing/forms/overview', days);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [templates, setTemplates] = useState(false);
  const rows = q.data?.forms ?? [];
  const tot = q.data?.totals;
  const shown = rows.filter((r) => (!search || r.name.toLowerCase().includes(search.toLowerCase())) && (!type || r.type === type));
  const publish = useMkAction((id: string) => api.post(`/forms/${id}/publish`), { success: t('published') });
  const unpublish = useMkAction((id: string) => api.patch(`/records/marketingForm/${id}`, { status: 'draft' }), { success: t('unpublished') });
  const copy = (r: Row) => { void navigator.clipboard?.writeText(`${window.location.origin}/api/v1/public/forms/${tenant}/${r.slug}/page`); };
  const place = (r: Row) => (r.status !== 'published' ? t('where.none') : r.hosted && r.embedHosts.length ? t('where.both') : r.embedHosts.length ? t('where.embedded', { host: r.embedHosts[0]! }) : t('where.hosted'));

  return (
    <RelayPage>
      <MarketingNav current="forms" />
      <RelayHeader
        title={t('title')}
        count={q.data ? f.number(rows.length) : undefined}
        subtitle={t('subtitle')}
        actions={
          <>
            <button type="button" className={relBtn} onClick={() => setTemplates(true)}><TemplatesIcon size={16} aria-hidden />{t('templates')}</button>
            <button type="button" className={relPrimary} onClick={() => router.push(`/${tenant}/marketing/forms/new`)}><PlusIcon size={16} aria-hidden />{t('new')}</button>
          </>
        }
      />
      <StatCards
        items={[
          { key: 'subs', label: t('stat.submissions'), value: tot ? f.number(tot.submissions) : '—', sub: tot ? (tot.submissionsDelta == null ? t('stat.lastDays', { days }) : t('stat.submissionsSub', { days, delta: tot.submissionsDelta, dir: tot.submissionsDelta >= 0 ? 'up' : 'down', n: Math.abs(tot.submissionsDelta) })) : '' },
          { key: 'new', label: t('stat.newContacts'), value: tot ? f.number(tot.newContacts) : '—', sub: tot ? t('stat.matched', { n: f.number(tot.matched) }) : '' },
          { key: 'v2s', label: t('stat.viewToSubmit'), value: tot?.viewToSubmit != null ? `${tot.viewToSubmit}%` : '—', sub: tot?.best ? t('stat.best', { name: tot.best.name, pct: tot.best.conversion }) : t('stat.noViews') },
          { key: 'consent', label: t('stat.withoutConsent'), value: tot ? f.number(tot.withoutConsent) : '—', sub: tot ? (tot.withoutConsentForm ? t('stat.noField', { name: tot.withoutConsentForm }) : t('stat.allConsent')) : '', attention: !!tot?.withoutConsent },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('search')} />
        <FilterChip label={t('filter.type')} value={type} onChange={setType} prefix={false} anyLabel={t('filter.any')} options={['lead_capture', 'event', 'survey'].map((x) => ({ value: x, label: t(`type.${x}`) }))} />
        <FilterChip label={t('filter.period')} value={days} onChange={(v) => setDays(v || '30')} prefix={false} icon={<CalendarIcon size={14} aria-hidden />} options={[{ value: '7', label: t('filter.days', { days: 7 }) }, { value: '30', label: t('filter.days', { days: 30 }) }, { value: '90', label: t('filter.days', { days: 90 }) }]} />
      </div>
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 1180 }}>
          <HeadRow cols={COLS}>
            <span>{t('col.form')}</span><span>{t('col.type')}</span><span>{t('col.where')}</span><span className="text-right">{t('col.views')}</span><span className="text-right">{t('col.submits')}</span><span>{t('col.conversion')}</span><span>{t('col.then')}</span><span>{t('col.consent')}</span><span />
          </HeadRow>
          {q.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : shown.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{rows.length ? t('noMatch') : t('empty')}</p> : shown.map((r) => {
            const draft = r.status !== 'published';
            const next = r.next[0];
            return (
              <BodyRow key={r.id} cols={COLS} min={60}>
                <Link href={`/${tenant}/marketing/forms/${r.id}`} className={cn('truncate font-semibold no-underline hover:underline', draft ? 'text-slate' : 'text-ink')}>{r.name}</Link>
                <span className="inline-flex h-6 flex-none items-center justify-self-start rounded-[3px] bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong">{t(`type.${r.type}`)}</span>
                <span className="text-[13px] text-slate-strong">{place(r)}</span>
                <span className="text-right tabular-nums">{draft ? '—' : f.number(r.views)}</span>
                <span className="text-right font-semibold tabular-nums">{draft ? '—' : f.number(r.submits)}</span>
                {draft || r.conversion == null ? <span className="text-slate">—</span> : <span className="flex items-center gap-2"><Meter pct={r.conversion} tone="bg-jade" /><span className="w-10 text-right text-[13px] font-semibold tabular-nums">{Math.round(r.conversion)}%</span></span>}
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] text-slate-strong">{next ? <><JourneysIcon size={14} className="flex-none" aria-hidden /><span className="min-w-0">{next.kind === 'assign' ? t('then.assign', { method: next.name }) : next.name}</span></> : '—'}</span>
                {draft ? <Pill tone="neutral">{t('status.draft')}</Pill> : r.hasConsent ? <span className="inline-flex items-center gap-1 text-[13px] text-jade-text"><CheckIcon size={14} aria-hidden />{t('consent.captured')}</span> : <span className="inline-flex items-center gap-1 text-[13px] text-champagne-text"><WarningIcon size={14} aria-hidden />{t('consent.missing')}</span>}
                <DropdownMenu
                  trigger={<button type="button" aria-label={t('actions')} title={t('actions')} className="flex size-8 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={16} aria-hidden /></button>}
                  items={[
                    { label: t('open'), onSelect: () => router.push(`/${tenant}/marketing/forms/${r.id}`) },
                    ...(draft ? [{ label: t('publish'), onSelect: () => publish.mutate(r.id) }] : [{ label: t('copyLink'), onSelect: () => copy(r) }, { label: t('unpublish'), onSelect: () => unpublish.mutate(r.id) }]),
                  ]}
                />
              </BodyRow>
            );
          })}
        </div>
      </Surface>
      <FormTemplates open={templates} onOpenChange={setTemplates} />
    </RelayPage>
  );
}
