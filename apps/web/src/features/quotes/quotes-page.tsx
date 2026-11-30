'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { CalendarIcon, Checkbox, ConversationsIcon, DownloadIcon, EmptyState, PaperPlaneIcon, PlusIcon, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useCommerceAction, useCommerceGet, useRecords, type Row } from '@/features/catalog/commerce';
import { BodyRow, Crumbs, FilterChip, HeadRow, Pill, RelayHeader, RelayPage, RelayTabs, SearchBox, StatCards, Surface, monoCls, relBtn, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { shortDay } from '@/features/relay/detail-ui';
import { NewQuotePanel } from './new-quote-panel';
import type { QuoteOverview, QuoteRow } from './types';

const COLS = '40px 112px minmax(0,1.6fr) 112px minmax(0,1.1fr) 104px 152px 136px';
const TONE: Record<QuoteRow['status'], PillTone | 'iris'> = { DRAFT: 'neutral', IN_REVIEW: 'champagne', APPROVED: 'iris', SENT: 'neutral', VIEWED: 'champagne', ACCEPTED: 'jade', REJECTED: 'critical', EXPIRED: 'neutral' };
type Tab = 'all' | 'drafts' | 'needsApproval' | 'ready' | 'withCustomers' | 'accepted' | 'closed';
type TaxRule = { kind: string; category: string; rateBps: number };
type Book = Row & { name: string; currency: string; isStandard: boolean };
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Quotes: where each one stands (drafts, ready, with the customer, accepted) and the one thing to do next on each row. */
export function QuotesPage() {
  const t = useTranslations('quoteDoc');
  const f = useFormat();
  const tenant = getTenant();
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [account, setAccount] = useState('');
  const [owner, setOwner] = useState('');
  const [valid, setValid] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);

  const overview = useQuery({ queryKey: qk(tenant, 'commerce', 'quotes', 'overview'), queryFn: async () => (await api.get<{ data: QuoteOverview }>('/quotes/overview')).data });
  const rules = useCommerceGet<TaxRule[]>('/commerce/tax-rules');
  const books = useRecords<Book>('priceBook', { sort: 'name:asc' });
  const o = overview.data;
  const money = (minor: string | bigint, currency?: string) => f.money({ amountMinor: String(minor), currencyCode: currency ?? o?.currency ?? f.currency });
  const vat = rules.data?.find((r) => r.kind === 'VAT' && r.category === 'STANDARD')?.rateBps;
  const book = books.data?.find((b) => b.isStandard && b.currency === o?.currency) ?? books.data?.find((b) => b.currency === o?.currency);

  const send = useCommerceAction((id: string) => api.post(`/quotes/${id}/send`), { success: t('sentToast') });
  const order = useCommerceAction((id: string) => api.post<{ data: { id: string } }>(`/orders/from-quote/${id}`), { success: t('orderCreated') });

  const rows = useMemo(() => {
    const now = new Date();
    const text = q.trim().toLowerCase();
    const until = valid === 'week' ? 7 : valid === 'month' ? 30 : valid === 'quarter' ? 90 : null;
    const horizon = until === null ? '' : isoDay(new Date(now.getTime() + until * 86_400_000));
    return (o?.rows ?? []).filter((r) => {
      if (tab === 'drafts' && r.rawStatus !== 'DRAFT') return false;
      if (tab === 'needsApproval' && r.rawStatus !== 'IN_REVIEW') return false;
      if (tab === 'ready' && r.rawStatus !== 'APPROVED') return false;
      if (tab === 'withCustomers' && !(r.rawStatus === 'SENT' && r.status !== 'EXPIRED')) return false;
      if (tab === 'accepted' && r.rawStatus !== 'ACCEPTED') return false;
      if (tab === 'closed' && !(r.rawStatus === 'REJECTED' || r.rawStatus === 'EXPIRED' || r.status === 'EXPIRED')) return false;
      if (account && r.customerId !== account) return false;
      if (owner && r.owner !== owner) return false;
      if (horizon && !(r.expiryDate && r.expiryDate <= horizon && r.expiryDate >= isoDay(now))) return false;
      if (text && !((r.number ?? '').toLowerCase().includes(text) || r.name.toLowerCase().includes(text) || (r.customer ?? '').toLowerCase().includes(text))) return false;
      return true;
    });
  }, [o, tab, q, account, owner, valid]);

  const accounts = useMemo(() => [...new Map((o?.rows ?? []).filter((r) => r.customerId).map((r) => [r.customerId!, r.customer ?? ''])).entries()].map(([value, label]) => ({ value, label })), [o]);
  const owners = useMemo(() => [...new Set((o?.rows ?? []).map((r) => r.owner).filter((v): v is string => !!v))].map((v) => ({ value: v, label: v })), [o]);

  const ago = (iso: string) => {
    const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return mins < 60 ? t('ago.min', { n: mins }) : mins < 2880 ? t('ago.hour', { n: Math.round(mins / 60) }) : t('ago.day', { n: Math.round(mins / 1440) });
  };
  const day = (iso: string | null) => (iso ? shortDay(iso, f.locale, f.timeZone) : '');
  const latest = (r: QuoteRow) => {
    switch (r.status) {
      case 'DRAFT': return t('latest.notSent');
      case 'IN_REVIEW': return t('latest.inReview');
      case 'APPROVED': return t('latest.approved');
      case 'SENT': return t('latest.sentUnopened', { date: day(r.sentAt) });
      case 'VIEWED': return t('latest.viewed', { n: r.views?.n ?? 1, ago: r.views ? ago(r.views.last) : '' });
      case 'ACCEPTED': return t('latest.accepted', { date: day(r.respondedAt) });
      case 'REJECTED': return t('latest.declined', { date: day(r.respondedAt) });
      default: return t('latest.expired', { date: day(r.expiryDate) });
    }
  };
  const followUp = (r: QuoteRow) => {
    const message = t('followUpMessage', { name: (r.contact ?? '').split(' ')[0] ?? '', number: r.number ?? '', quote: r.name });
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
  };

  const exportCsv = () => {
    const chosen = picked.size ? rows.filter((r) => picked.has(r.id)) : rows;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const head = [t('col.number'), t('col.quote'), t('col.customer'), t('col.status'), t('col.valid'), t('col.total')];
    const lines = chosen.map((r) => [r.number ?? '', r.name, r.customer ?? '', t(`status.${r.status}`), r.expiryDate ?? '', String(Number(r.totalMinor) / 100)].map(esc).join(','));
    const url = URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: 'quotes.csv' }).click();
    URL.revokeObjectURL(url);
    notify.success(t('exported'));
  };

  const s = o?.stats;
  const tabs = [
    { key: 'all', label: t('tab.all'), count: o?.tabs.all },
    { key: 'drafts', label: t('tab.drafts'), count: o?.tabs.drafts },
    { key: 'needsApproval', label: t('tab.needsApproval'), count: o?.tabs.needsApproval },
    { key: 'ready', label: t('tab.ready'), count: o?.tabs.ready },
    { key: 'withCustomers', label: t('tab.withCustomers'), count: o?.tabs.withCustomers },
    { key: 'accepted', label: t('tab.accepted'), count: o?.tabs.accepted },
    { key: 'closed', label: t('tab.closed'), count: o?.tabs.closed },
  ];
  const subtitle = [vat !== undefined ? t('subtitleVat', { rate: String(vat / 100) }) : t('subtitleTotals'), book && o ? t('subtitleBook', { currency: o.currency, book: book.isStandard ? t('standardBook') : book.name }) : null].filter(Boolean).join(' · ');

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader
        title={t('title')}
        count={o?.tabs.all}
        subtitle={o ? subtitle : ' '}
        actions={
          <>
            <button type="button" className={relBtn} onClick={exportCsv}><DownloadIcon size={16} strokeWidth={2} aria-hidden />{t('export')}</button>
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} strokeWidth={2} aria-hidden />{t('new')}</button>
          </>
        }
      />
      <StatCards
        items={[
          { key: 'drafts', label: t('stat.drafts'), value: s ? money(s.drafts.amountMinor) : '–', sub: s ? t('stat.draftsSub', { count: s.drafts.count }) : ' ' },
          { key: 'ready', label: t('stat.ready'), value: s ? money(s.ready.amountMinor) : '–', attention: !!s && s.ready.count > 0, sub: s ? (s.ready.count ? t('stat.readySub', { count: s.ready.count }) : t('stat.readyNone')) : ' ' },
          { key: 'with', label: t('stat.withCustomers'), value: s ? money(s.withCustomers.amountMinor) : '–', sub: s ? t('stat.withCustomersSub', { count: s.withCustomers.count, opened: s.withCustomers.opened }) : ' ' },
          { key: 'acc', label: t('stat.accepted'), value: s ? money(s.accepted.amountMinor) : '–', sub: s ? t('stat.acceptedSub', { count: s.accepted.count, pending: s.accepted.notInvoiced }) : ' ' },
        ]}
      />
      <RelayTabs label={t('title')} tabs={tabs} value={tab} onChange={(k) => setTab(k as Tab)} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={t('search')} />
        <FilterChip label={t('filter.account')} value={account} options={accounts} onChange={setAccount} anyLabel={t('filter.any')} prefix={false} />
        <FilterChip label={t('filter.owner')} value={owner} options={owners} onChange={setOwner} anyLabel={t('filter.any')} prefix={false} />
        <FilterChip label={t('filter.valid')} value={valid} icon={<CalendarIcon size={14} strokeWidth={2} aria-hidden />} options={[{ value: 'week', label: t('range.week') }, { value: 'month', label: t('range.month') }, { value: 'quarter', label: t('range.quarter') }]} onChange={setValid} anyLabel={t('filter.any')} prefix={false} />
        <span className="flex-1" />
        <span className="text-[13px] text-slate">{t('sorted')}</span>
      </div>
      <Surface>
        {overview.isLoading ? <Skeleton className="m-4 h-40" /> : !rows.length ? (
          <EmptyState title={o?.tabs.all ? t('emptyFiltered') : t('empty')} />
        ) : (
          <div role="grid" className="overflow-x-auto">
            <div className="min-w-[1000px]">
              <HeadRow cols={COLS}>
                <span /><span>{t('col.number')}</span><span>{t('col.quote')}</span><span>{t('col.status')}</span><span>{t('col.latest')}</span><span>{t('col.valid')}</span><span className="text-right">{t('col.total')}</span><span />
              </HeadRow>
              {rows.map((r) => {
                const live = r.rawStatus !== 'ACCEPTED' && r.rawStatus !== 'REJECTED' && r.rawStatus !== 'EXPIRED' && r.status !== 'EXPIRED';
                return (
                  <BodyRow key={r.id} cols={COLS} min={60}>
                    <span><Checkbox look="table" aria-label={t('select', { number: r.number ?? r.name })} checked={picked.has(r.id)} onCheckedChange={(c) => setPicked((cur) => { const n = new Set(cur); if (c === true) n.add(r.id); else n.delete(r.id); return n; })} /></span>
                    <span className="flex items-baseline gap-1.5">
                      <Link href={`/${tenant}/quotes/${r.id}`} className={`${monoCls} text-jade-link no-underline hover:underline`}>{r.number ?? t('draft')}</Link>
                      <span className="text-[12px] text-slate">v{r.version}</span>
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-semibold">{r.name}</span>
                      <span className="truncate text-[12px] text-slate">{[r.customer, r.contact].filter(Boolean).join(' · ')}</span>
                    </span>
                    <Pill tone={TONE[r.status] === 'iris' ? 'neutral' : (TONE[r.status] as PillTone)} className={TONE[r.status] === 'iris' ? 'bg-status-available-tint text-status-available-text' : undefined}>{t(`status.${r.status}`)}</Pill>
                    <span className="truncate text-[13px] text-slate-strong">{latest(r)}</span>
                    <span className="flex flex-col">
                      {live && r.expiryDate ? (
                        <>
                          <span className="tabular-nums">{shortDay(r.expiryDate, f.locale)}</span>
                          {r.daysLeft !== null && <span className="text-[12px] text-slate">{r.daysLeft >= 0 ? (r.daysLeft === 0 ? t('today') : t('in', { count: r.daysLeft })) : t('lapsed', { count: -r.daysLeft })}</span>}
                        </>
                      ) : <span className="tabular-nums">—</span>}
                    </span>
                    <span className="text-right font-semibold tabular-nums">{money(r.totalMinor, r.currency)}</span>
                    <span className="flex justify-end">
                      {r.rawStatus === 'ACCEPTED' && !r.invoice && !r.hasOrder && <button type="button" className={relRowBtn} disabled={order.isPending} onClick={() => order.mutate(r.id, { onSuccess: () => { window.location.assign(`/${tenant}/quotes/${r.id}`); } })}>{t('action.createOrder')}</button>}
                      {r.rawStatus === 'ACCEPTED' && r.invoice && <Link href={`/${tenant}/invoices/${r.invoice.id}`} className={`${monoCls} text-jade-link no-underline hover:underline`}>{r.invoice.number ?? t('draft')}</Link>}
                      {r.rawStatus === 'APPROVED' && <button type="button" className={relRowBtn} disabled={send.isPending} onClick={() => send.mutate(r.id)}><PaperPlaneIcon size={16} strokeWidth={2} aria-hidden />{t('action.send')}</button>}
                      {r.status === 'VIEWED' && <button type="button" className={relRowBtn} onClick={() => followUp(r)}><ConversationsIcon size={16} strokeWidth={2} aria-hidden />{t('action.followUp')}</button>}
                    </span>
                  </BodyRow>
                );
              })}
              {o && (
                <div className="flex h-12 items-center px-4 text-[13px] text-slate-strong">
                  {t('footer', { count: o.footer.count, total: money(o.footer.totalMinor) })}
                  <span className="flex-1" />
                  {t('footerNote')}
                </div>
              )}
            </div>
          </div>
        )}
      </Surface>
      <NewQuotePanel open={creating} onOpenChange={setCreating} />
    </RelayPage>
  );
}
