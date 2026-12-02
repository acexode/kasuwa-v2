'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { Banner, ConversationsIcon, DownloadIcon, DropdownMenu, EmailIcon, MoreIcon, PlusIcon, SmsIcon, Skeleton, WarningIcon, cn } from '@kasuwa/ui';
import { useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useFormat } from '@/lib/preferences';
import { MarketingNav, stamp } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction, type IntegrationStatus } from '@/features/marketing/hooks';
import { BodyRow, FilterChip, HeadRow, Meter, Pill, RelayHeader, RelayPage, SearchBox, StatCards, Surface, relBtn, relPrimary, relRowBtn } from '@/features/relay/relay-ui';

export type SegmentRow = {
  id: string; name: string; description: string | null; objectType: string; mode: string; rules: unknown; members: number; contactable: number;
  reach: { whatsapp: number; sms: number; email: number } | null; lastMaterialisedAt: string | null; updatedAt: string; owner: string | null;
  usedIn: { journeys: number; broadcasts: number; broadcastDrafts: number }; blockedChannels: ('whatsapp' | 'sms' | 'email')[];
};
type Overview = { segments: SegmentRow[]; totals: { contacts: number; unique: number; whatsapp: number; sms: number; email: number; attention: number } };

const COLS = 'minmax(0,1.8fr) 96px 220px 112px 96px minmax(0,1fr) 40px';

function Reach({ icon, n, title, dead }: { icon: ReactNode; n: number | null; title: string; dead: boolean }) {
  const f = useFormat();
  return <span title={title} className={cn('inline-flex items-center gap-1 text-[13px] tabular-nums', dead ? 'text-status-critical-text' : 'text-slate')}>{icon}{n === null ? '—' : f.number(n)}</span>;
}

export function SegmentsPage() {
  const t = useTranslations('mktA.segments');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const q = useMk<Overview>('/segments/overview');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [usedIn, setUsedIn] = useState('');
  const [owner, setOwner] = useState('');
  const refresh = useMkAction((id: string) => api.post(`/segments/${id}/refresh`), { success: t('refreshed') });
  const qc = useQueryClient();
  const remove = useMkAction(async (id: string) => { await api.delete(`/records/segment/${id}`); return id; }, {
    onDone: (id) => notify.undoable(t('deleted'), async () => {
      try { await api.post(`/records/segment/${id}/restore`); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') }); notify.success(t('restored')); } catch (e) { notify.error(e); }
    }, t('undo')),
  });
  const rows = q.data?.segments ?? [];
  const owners = useMemo(() => [...new Set(rows.map((r) => r.owner).filter((o): o is string => !!o))], [rows]);
  const shown = rows.filter((r) => {
    if (search && !r.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (type && (type === 'static') !== (r.mode === 'static')) return false;
    if (usedIn === 'journeys' && !r.usedIn.journeys) return false;
    if (usedIn === 'broadcasts' && !r.usedIn.broadcasts && !r.usedIn.broadcastDrafts) return false;
    if (usedIn === 'none' && (r.usedIn.journeys || r.usedIn.broadcasts || r.usedIn.broadcastDrafts)) return false;
    if (owner && r.owner !== owner) return false;
    return true;
  });
  const tot = q.data?.totals;
  const attention = rows.find((r) => r.blockedChannels.length > 0);
  const ago = (n: number, unit: 'min' | 'h' | 'd') => t('ago', { n, unit });
  const channelOf = (s: SegmentRow) => (s.blockedChannels.includes('whatsapp') ? 'whatsapp' : s.blockedChannels[0]!);
  const num = (n: number) => f.number(n);
  const usedText = (s: SegmentRow) => [s.usedIn.journeys ? t('used.journeys', { count: s.usedIn.journeys }) : '', s.usedIn.broadcasts ? t('used.broadcasts', { count: s.usedIn.broadcasts }) : '', s.usedIn.broadcastDrafts ? t('used.draft', { count: s.usedIn.broadcastDrafts }) : ''].filter(Boolean).join(' · ') || '—';

  return (
    <RelayPage>
      <MarketingNav current="segments" />
      <RelayHeader
        title={t('title')}
        count={q.data ? num(rows.length) : undefined}
        subtitle={t('subtitle')}
        actions={
          <>
            <Link href={`/${tenant}/import`} className={cn(relBtn, 'no-underline')}><DownloadIcon size={16} aria-hidden />{t('import')}</Link>
            <button type="button" className={relPrimary} onClick={() => router.push(`/${tenant}/marketing/segments/new`)}><PlusIcon size={16} aria-hidden />{t('new')}</button>
          </>
        }
      />
      {status.data && !status.data.consentConfigured && <Banner tone="warning" title={t('consentOff.title')}>{t('consentOff.body')}</Banner>}
      <StatCards
        items={[
          { key: 'contacts', label: t('stat.contacts'), value: tot ? num(tot.contacts) : '—', sub: tot ? t('stat.unique', { count: tot.unique }) : '' },
          { key: 'wa', label: t('stat.whatsapp'), value: tot ? num(tot.whatsapp) : '—', sub: tot ? t('stat.optedIn', { pct: tot.contacts ? Math.round((tot.whatsapp / tot.contacts) * 100) : 0 }) : '' },
          { key: 'sms', label: t('stat.sms'), value: tot ? num(tot.sms) : '—', sub: t('stat.afterDnd') },
          { key: 'att', label: t('stat.attention'), value: tot ? t('stat.segments', { count: tot.attention }) : '—', sub: t('stat.cannotMessage'), attention: !!tot?.attention },
        ]}
      />
      {attention && (
        <div className="flex flex-wrap items-center gap-3 rounded-[12px] bg-champagne-tint px-4 py-3 text-[13px] leading-normal shadow-[inset_0_0_0_1px_rgb(201_150_47/0.35)]">
          <span className="text-champagne-text"><WarningIcon size={16} aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="font-semibold">{t(`notice.${channelOf(attention)}.title`, { name: attention.name })}</span>{' '}
            <span className="text-slate-strong">{t(`notice.${channelOf(attention)}.body`, { count: attention.members })}</span>
          </span>
          {channelOf(attention) === 'whatsapp' && (
            <button type="button" className={cn(relRowBtn, '!h-8 !text-[14px]')} onClick={() => router.push(`/${tenant}/marketing/broadcasts/new?segment=${attention.id}&channel=sms&optin=1`)}>{t('notice.optIn')}</button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('search')} />
        <FilterChip label={t('filter.type')} value={type} onChange={setType} anyLabel={t('filter.any')} options={[{ value: 'dynamic', label: t('type.dynamic') }, { value: 'static', label: t('type.static') }]} />
        <FilterChip label={t('filter.usedIn')} value={usedIn} onChange={setUsedIn} anyLabel={t('filter.any')} options={[{ value: 'journeys', label: t('filter.journeys') }, { value: 'broadcasts', label: t('filter.broadcasts') }, { value: 'none', label: t('filter.unused') }]} />
        <FilterChip label={t('filter.owner')} value={owner} onChange={setOwner} anyLabel={t('filter.any')} options={owners.map((o) => ({ value: o, label: o }))} />
      </div>
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 980 }}>
        <HeadRow cols={COLS}>
          <span>{t('col.segment')}</span><span className="text-right">{t('col.members')}</span><span>{t('col.reach')}</span><span>{t('col.type')}</span><span>{t('col.updated')}</span><span>{t('col.usedIn')}</span><span />
        </HeadRow>
        {q.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : shown.length === 0 ? (
          <p className="m-0 px-4 py-8 text-center text-md text-slate">{rows.length ? t('noMatch') : t('empty')}</p>
        ) : shown.map((s) => {
          const reach = s.reach;
          const blockedText = s.blockedChannels[0] ? t(`blocked.${s.blockedChannels[0]}`) : null;
          const pct = reach && s.members ? Math.round((reach.whatsapp / s.members) * 100) : 0;
          return (
            <BodyRow key={s.id} cols={COLS} min={72} className={cn(s.blockedChannels.length > 0 && 'shadow-[inset_2px_0_0_var(--k-champagne)]')}>
              <span className="flex min-w-0 flex-col gap-0.5">
                <Link href={`/${tenant}/marketing/segments/${s.id}`} className="font-semibold text-ink no-underline hover:underline">{s.name}</Link>
                <span className="truncate text-[12px] text-slate">{s.description || t('built', { kind: t(`object.${s.objectType === 'lead' ? 'lead' : 'person'}`) })}</span>
                {blockedText && <span className="text-[12px] font-semibold text-champagne-text">{blockedText}</span>}
              </span>
              <span className="text-right font-semibold tabular-nums">{num(s.members)}</span>
              <span className="flex flex-col gap-1">
                <span className="flex gap-3">
                  <Reach icon={<ConversationsIcon size={12} aria-hidden />} n={reach?.whatsapp ?? null} title={t('reach.whatsapp')} dead={!!reach && reach.whatsapp === 0 && s.members > 0} />
                  <Reach icon={<SmsIcon size={12} aria-hidden />} n={reach?.sms ?? null} title={t('reach.sms')} dead={!!reach && reach.sms === 0 && s.members > 0} />
                  <Reach icon={<EmailIcon size={12} aria-hidden />} n={reach?.email ?? null} title={t('reach.email')} dead={!!reach && reach.email === 0 && s.members > 0} />
                </span>
                <span className="flex w-[180px]"><Meter pct={pct} tone="bg-jade" /></span>
              </span>
              <Pill tone={s.mode === 'static' ? 'neutral' : 'jade'}>{t(s.mode === 'static' ? 'type.static' : 'type.dynamic')}</Pill>
              <span className="text-[13px] text-slate">{stamp(s.lastMaterialisedAt ?? s.updatedAt, f.locale, ago)}</span>
              <span className="text-[13px] text-slate-strong">{usedText(s)}</span>
              <DropdownMenu
                trigger={<button type="button" aria-label={t('actions')} title={t('actions')} className="relative flex size-8 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={18} aria-hidden /></button>}
                items={[
                  { label: t('menu.open'), onSelect: () => router.push(`/${tenant}/marketing/segments/${s.id}`) },
                  { label: t('menu.refresh'), onSelect: () => refresh.mutate(s.id) },
                  { label: t('menu.broadcast'), onSelect: () => router.push(`/${tenant}/marketing/broadcasts/new?segment=${s.id}`) },
                  { label: t('menu.delete'), onSelect: () => remove.mutate(s.id) },
                ]}
              />
            </BodyRow>
          );
        })}
        </div>
      </Surface>
    </RelayPage>
  );
}
