'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, CalendarIcon, ConversationsIcon, EmailIcon, Input, PlusIcon, Sheet, SettingsIcon, Skeleton, SmsIcon, SparklesIcon, Tag, Button, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from './marketing-nav';
import { useMk, useMkAction, type IntegrationStatus } from './hooks';
import { BodyRow, FilterChip, HeadRow, Pill, RelayHeader, RelayPage, SearchBox, StatCards, Surface, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';

export type BroadcastRow = {
  id: string; name: string; channel: 'whatsapp' | 'sms' | 'email'; status: string; segmentId: string | null; segmentName: string | null; scheduledAt: string | null; completedAt: string | null; createdAt: string;
  recipients: number; sent: number; skipped: number; failed: number; delivered: number; read: number; replied: number; costMinor: string | null; currencyCode: string;
};
type Overview = {
  broadcasts: BroadcastRow[];
  totals: { bestReadHour: number | null; timeZone: string; sent: number; broadcasts: number; delivered: number | null; deliveredWhatsapp: number | null; deliveredSms: number | null; read: number | null; readWhatsapp: number | null; spendMinor: string; currencyCode: string };
};

const COLS = 'minmax(0,1.5fr) 112px minmax(0,1fr) 112px 140px 88px 96px 96px 88px 120px';
const TONE: Record<string, PillTone> = { sent: 'jade', sending: 'champagne', draft: 'neutral', cancelled: 'critical' };
/** The design's indigo "Scheduled" pill: the available-status tint. */
const SCHEDULED = 'bg-status-available-tint text-status-available-text';

function Keywords({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('mktA.broadcasts.keywords');
  const k = useMk<{ custom: string[]; all: string[] }>('/marketing/optouts/keywords');
  const [word, setWord] = useState('');
  const add = useMkAction(() => api.post('/marketing/optouts/keywords', { keyword: word }), { onDone: () => setWord('') });
  const del = useMkAction((w: string) => api.delete(`/marketing/optouts/keywords/${encodeURIComponent(w)}`));
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('title')} subtitle={t('subtitle')}>
      <div className="flex flex-col gap-4 p-6">
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">{k.data?.all.map((w) => <li key={w}>{k.data!.custom.includes(w) ? <Tag onRemove={() => del.mutate(w)} removeLabel={t('remove')}>{w}</Tag> : <Tag color="gray">{w}</Tag>}</li>)}</ul>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (word.trim().length > 1) add.mutate(undefined); }}>
          <Input aria-label={t('new')} placeholder={t('new')} value={word} onChange={(e) => setWord(e.target.value)} />
          <Button type="submit">{t('add')}</Button>
        </form>
        <p className="m-0 text-[13px] text-slate">{t('note')}</p>
      </div>
    </Sheet>
  );
}

export function BroadcastsPage() {
  const t = useTranslations('mktA.broadcasts');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const q = useMk<Overview>('/marketing/broadcasts/overview');
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState('');
  const [st, setSt] = useState('');
  const [period, setPeriod] = useState('month');
  const [kw, setKw] = useState(false);
  const rows = q.data?.broadcasts ?? [];
  const now = new Date();
  const since = period === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1) : period === '30' ? new Date(now.getTime() - 30 * 86_400_000) : null;
  const shown = rows.filter((b) => (!search || b.name.toLowerCase().includes(search.toLowerCase())) && (!channel || b.channel === channel) && (!st || b.status === st) && (!since || new Date(b.scheduledAt ?? b.createdAt) >= since || b.status === 'draft'));
  const tot = q.data?.totals;
  const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 10) / 10}%`);
  const rate = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 1000) / 10}%` : '—');
  const money = (minor: string | null, cur: string) => (minor === null ? '—' : f.money({ amountMinor: minor, currencyCode: cur }));

  return (
    <RelayPage>
      <MarketingNav current="broadcasts" />
      <RelayHeader
        title={t('title')}
        count={q.data ? f.number(rows.length) : undefined}
        subtitle={t('subtitle')}
        actions={
          <>
            <button type="button" className={relBtn} onClick={() => setKw(true)}><SettingsIcon size={16} aria-hidden />{t('keywordsButton')}</button>
            <button type="button" className={relPrimary} onClick={() => router.push(`/${tenant}/marketing/broadcasts/new`)}><PlusIcon size={16} aria-hidden />{t('new')}</button>
          </>
        }
      />
      {status.data && !status.data.channelsConfigured && <Banner tone="warning" title={t('channelsOff.title')}>{t('channelsOff.body')}</Banner>}
      <StatCards
        items={[
          { key: 'sent', label: t('stat.sent'), value: tot ? f.number(tot.sent) : '—', sub: tot ? t('stat.broadcasts', { count: tot.broadcasts }) : '' },
          { key: 'delivered', label: t('stat.delivered'), value: tot ? pct(tot.delivered) : '—', sub: tot ? t('stat.deliveredSub', { wa: pct(tot.deliveredWhatsapp), sms: pct(tot.deliveredSms) }) : '' },
          { key: 'read', label: t('stat.read'), value: tot ? pct(tot.read) : '—', sub: tot ? t('stat.readSub', { wa: pct(tot.readWhatsapp) }) : '' },
          { key: 'spend', label: t('stat.spend'), value: tot ? money(tot.spendMinor, tot.currencyCode) : '—', sub: t('stat.spendSub') },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('search')} />
        <FilterChip label={t('filter.channel')} value={channel} onChange={setChannel} anyLabel={t('filter.any')} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }]} />
        <FilterChip label={t('filter.status')} value={st} onChange={setSt} anyLabel={t('filter.any')} options={['draft', 'scheduled', 'sending', 'sent', 'cancelled'].map((s) => ({ value: s, label: t(`status.${s}`) }))} />
        <FilterChip label={t('filter.period')} value={period} onChange={setPeriod} prefix={false} icon={<CalendarIcon size={14} aria-hidden />} idle={t('filter.allTime')} options={[{ value: 'month', label: t('filter.month') }, { value: '30', label: t('filter.days30') }]} anyLabel={t('filter.allTime')} />
      </div>
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 1240 }}>
        <HeadRow cols={COLS}>
          <span>{t('col.broadcast')}</span><span>{t('col.channel')}</span><span>{t('col.audience')}</span><span>{t('col.status')}</span><span>{t('col.sendTime')}</span>
          <span className="text-right">{t('col.recipients')}</span><span className="text-right">{t('col.delivered')}</span><span className="text-right">{t('col.read')}</span><span className="text-right">{t('col.replied')}</span><span className="text-right">{t('col.cost')}</span>
        </HeadRow>
        {q.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : shown.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{rows.length ? t('noMatch') : t('empty')}</p> : shown.map((b) => {
          const when = b.scheduledAt ?? b.completedAt;
          const done = b.status === 'sent' || b.status === 'sending';
          const href = b.status === 'draft' || b.status === 'scheduled' ? `/${tenant}/marketing/broadcasts/${b.id}` : `/${tenant}/marketing/broadcasts/${b.id}/results`;
          return (
            <BodyRow key={b.id} cols={COLS} min={60}>
              <Link href={href} className="truncate font-semibold text-ink no-underline hover:underline">{b.name}</Link>
              <span className="inline-flex items-center gap-1.5 text-[13px] text-slate-strong">{b.channel === 'whatsapp' ? <ConversationsIcon size={14} aria-hidden /> : b.channel === 'email' ? <EmailIcon size={14} aria-hidden /> : <SmsIcon size={14} aria-hidden />}{b.channel === 'whatsapp' ? 'WhatsApp' : b.channel === 'email' ? 'Email' : 'SMS'}</span>
              <span className="truncate text-[13px] text-slate-strong">{b.segmentName ?? '—'}</span>
              <Pill tone={TONE[b.status] ?? 'neutral'} className={cn(b.status === 'scheduled' && SCHEDULED)}>{t(`status.${b.status}`)}</Pill>
              <span className="text-[13px] text-slate-strong tabular-nums">{when ? f.dateTime(when) : t('notScheduled')}</span>
              <span className="text-right tabular-nums">{f.number(b.recipients)}</span>
              <span className="text-right tabular-nums">{done && b.sent ? rate(b.delivered, b.sent) : '—'}</span>
              <span className="text-right tabular-nums">{done && b.delivered ? rate(b.read, b.delivered) : '—'}</span>
              <span className="text-right tabular-nums">{done && b.delivered ? rate(b.replied, b.delivered) : '—'}</span>
              <span className="text-right font-semibold tabular-nums">{b.costMinor !== null && (b.status === 'draft' || b.status === 'scheduled') ? '≈ ' : ''}{money(b.costMinor, b.currencyCode)}</span>
            </BodyRow>
          );
        })}
        </div>
      </Surface>
      {tot?.bestReadHour != null && (
        <div className="flex gap-3 rounded-[12px] bg-surface-sunken px-4 py-3 text-[13px] leading-normal text-slate-strong">
          <SparklesIcon size={16} className="flex-none" aria-hidden />
          <span><b className="font-semibold text-ink">{t('tip.lead')}</b> {t('tip.body', { from: `${String(tot.bestReadHour).padStart(2, '0')}:00`, to: `${String((tot.bestReadHour + 1) % 24).padStart(2, '0')}:00`, tz: tot.timeZone === 'Africa/Lagos' ? 'WAT' : tot.timeZone })}</span>
        </div>
      )}
      <Keywords open={kw} onOpenChange={setKw} />
    </RelayPage>
  );
}

