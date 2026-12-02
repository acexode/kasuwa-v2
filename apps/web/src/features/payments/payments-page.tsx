'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DownloadIcon, DropdownMenu, EmptyState, LinkIcon, MoreIcon, PlusIcon, SearchIcon, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { BodyRow, Crumbs, HeadRow, Pill, RelayHeader, RelayPage, RelayTabs, SideCard, StatCards, Surface, monoCls, relBtn, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { MatchPanel } from './match-panel';
import { PaymentLinkDialog, RecordPaymentDialog } from './payment-dialogs';
import type { Overview, PayRow } from './types';
import { arrivalText, methodLabel, minorToNumber, providerLabel, reasonText, useHm, useMoney } from './util';

const NEEDS_COLS = 'minmax(0,1.2fr) 140px 72px minmax(0,1.5fr) 180px';
const LIST_COLS = '64px minmax(0,1.3fr) 96px 132px 104px 112px 132px 96px';
type Tab = 'needs' | 'today' | 'month' | 'refunds' | 'failed';

function statusKey(r: PayRow): string {
  if (r.status === 'SUCCEEDED') return r.invoice ? 'MATCHED' : 'UNMATCHED';
  return r.status;
}
function statusTone(r: PayRow): PillTone {
  const k = statusKey(r);
  return k === 'MATCHED' ? 'jade' : k === 'UNMATCHED' ? 'champagne' : k === 'FAILED' ? 'critical' : 'neutral';
}

/** Payments: reconciliation first. What needs a match, with a suggested invoice, then what matched; provider setup lives in Settings. */
export function PaymentsPage() {
  const t = useTranslations('payments');
  const f = useFormat();
  const hm = useHm();
  const tenant = getTenant();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('COMMERCE_ADMIN') ?? false;
  const [tab, setTab] = useState<Tab>('needs');
  const [matching, setMatching] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [linking, setLinking] = useState(false);

  const overview = useQuery({ queryKey: qk(tenant, 'commerce', 'payments', 'overview'), queryFn: async () => (await api.get<{ data: Overview }>('/payments/reconciliation')).data });
  const listed = useQuery({
    queryKey: qk(tenant, 'commerce', 'payments', 'rows', tab),
    enabled: tab !== 'needs',
    queryFn: async () => (await api.get<{ data: PayRow[] }>('/payments/reconciliation/rows', { query: { tab } })).data,
  });
  const o = overview.data;
  const money = useMoney(o?.currency ?? f.currency);
  const needs = o?.needsMatching ?? [];

  const connected = (o?.providers ?? []).filter((p) => p.connected).map((p) => providerLabel(p.provider));
  const bank = o?.settlement ?? null;
  const settles = bank ? t('settles', { bank: bank.bankName, last4: bank.accountLast4, schedule: t(bank.payoutDays === 'WEEKDAYS' ? 'schedule.weekdays' : 'schedule.daily', { time: bank.payoutTime }) }) : null;
  const subtitle = !o ? ' ' : [connected.length ? t('subtitle', { providers: new Intl.ListFormat(f.locale, { style: 'long', type: 'conjunction' }).format(connected), count: connected.length }) : t('subtitleNone'), settles].filter(Boolean).join(' · ');

  const ago = (iso: string | null) => {
    if (!iso) return '';
    const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return mins < 60 ? t('ago.min', { n: mins }) : mins < 2880 ? t('ago.hour', { n: Math.round(mins / 60) }) : t('ago.day', { n: Math.round(mins / 1440) });
  };
  const s = o?.summary;
  const po = o?.payout;
  const delta = s ? BigInt(s.receivedToday.amountMinor) - BigInt(s.receivedToday.yesterdayMinor) : 0n;
  const yDay = userDateTimeFormat(f.locale, { weekday: 'long', timeZone: f.timeZone }).format(new Date(Date.now() - 86_400_000));
  const receivedSub = s
    ? [t('payments', { count: s.receivedToday.count }), BigInt(s.receivedToday.yesterdayMinor) === 0n ? null : delta === 0n ? t('sameAs', { day: yDay }) : t(delta > 0n ? 'moreThan' : 'lessThan', { amount: money((delta < 0n ? -delta : delta).toString()), day: yDay })].filter(Boolean).join(' · ')
    : ' ';

  const tabs = [
    { key: 'needs', label: t('tab.needs'), count: o?.tabs.needs },
    { key: 'today', label: t('tab.today'), count: o?.tabs.today },
    { key: 'month', label: t('tab.month'), count: o?.tabs.month },
    { key: 'refunds', label: t('tab.refunds'), count: o?.tabs.refunds },
    { key: 'failed', label: t('tab.failed'), count: o?.tabs.failed },
  ];

  const exportCsv = () => {
    const rows = tab === 'needs' ? needs : (listed.data ?? o?.matchedToday ?? []);
    const head = [t('col.time'), t('col.payer'), t('col.invoice'), t('col.method'), t('col.provider'), t('col.reference'), t('col.amount'), t('col.status')];
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [r.paidAt, r.payer, r.invoice?.number ?? '', methodLabel(r.method, t), providerLabel(r.provider), r.reference ?? '', String(minorToNumber(r.amountMinor)), t(`status.${statusKey(r)}`)].map(esc).join(','));
    const url = URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'payments.csv' });
    a.click();
    URL.revokeObjectURL(url);
    notify.success(t('exported'));
  };

  const listTable = (title: string, rows: PayRow[], link?: { label: string; onClick: () => void }) => (
    <Surface>
      <div className="flex items-center justify-between p-4">
        <span className="text-lg font-semibold">{title}</span>
        {link && <button type="button" className="text-[13px] font-semibold text-jade-link" onClick={link.onClick}>{link.label}</button>}
      </div>
      <div role="grid" className="overflow-x-auto">
        <div className="min-w-[860px]">
          <HeadRow cols={LIST_COLS}>
            <span>{t('col.time')}</span><span>{t('col.payer')}</span><span>{t('col.invoice')}</span><span>{t('col.method')}</span><span>{t('col.provider')}</span><span>{t('col.reference')}</span><span className="text-right">{t('col.amount')}</span><span>{t('col.status')}</span>
          </HeadRow>
          {rows.map((r) => (
            <BodyRow key={r.id} cols={LIST_COLS}>
              <span className="text-[13px] text-slate tabular-nums">{hm(r.paidAt)}</span>
              <span className="truncate font-medium">{r.payer}</span>
              {r.invoice ? <Link href={`/${tenant}/invoices/${r.invoice.id}`} className={`${monoCls} text-jade-link hover:underline`}>{r.invoice.number ?? '–'}</Link> : <span className="text-slate">–</span>}
              <span className="text-slate-strong tabular-nums">{methodLabel(r.method, t)}</span>
              <span className="text-slate-strong">{providerLabel(r.provider)}</span>
              <span className={`${monoCls} truncate text-slate-strong`}>{r.reference}</span>
              <span className="text-right font-semibold tabular-nums">{money(r.amountMinor, r.currency)}</span>
              <Pill tone={statusTone(r)}>{t(`status.${statusKey(r)}`)}</Pill>
            </BodyRow>
          ))}
        </div>
      </div>
    </Surface>
  );

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader
        title={t('title')}
        subtitle={subtitle}
        actions={
          <>
            <button type="button" className={relBtn} onClick={() => setRecording(true)}><PlusIcon size={16} aria-hidden />{t('record')}</button>
            <button type="button" className={relBtn} onClick={exportCsv}><DownloadIcon size={16} aria-hidden />{t('export')}</button>
            <button type="button" className={relPrimary} onClick={() => setLinking(true)}><LinkIcon size={16} aria-hidden />{t('sendLink')}</button>
          </>
        }
      />
      <StatCards
        items={[
          { key: 'received', label: t('stat.received'), value: s ? money(s.receivedToday.amountMinor) : '–', sub: receivedSub },
          { key: 'matched', label: t('stat.matched'), value: s ? money(s.matchedToday.amountMinor) : '–', sub: s ? t('stat.matchedSub', { count: s.matchedToday.count, invoices: s.matchedToday.invoices }) : ' ' },
          { key: 'needs', label: t('stat.needs'), value: s ? money(s.needsMatching.amountMinor) : '–', attention: !!s && s.needsMatching.count > 0, sub: s ? (s.needsMatching.count ? t('stat.needsSub', { count: s.needsMatching.count, age: ago(s.needsMatching.oldestAt) }) : t('stat.needsNone')) : ' ' },
          { key: 'refunds', label: t('stat.refunds'), value: s ? money(s.refundsMonth.amountMinor) : '–', sub: s ? t('stat.refundsSub', { count: s.refundsMonth.count }) : ' ' },
        ]}
      />
      <RelayTabs label={t('title')} value={tab} onChange={(k) => setTab(k as Tab)} tabs={tabs} />

      <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-5 max-lg:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-5">
          {overview.isPending ? <Skeleton className="h-48 w-full" /> : tab === 'needs' ? (
            <>
              {needs.length === 0 ? (
                <Surface className="p-6"><EmptyState title={t('empty.needsTitle')} description={t('empty.needsHint')} /></Surface>
              ) : (
                <Surface>
                  <div role="grid" className="overflow-x-auto">
                    <div className="min-w-[780px]">
                      <HeadRow cols={NEEDS_COLS}>
                        <span>{t('col.payer')}</span><span className="text-right">{t('col.amount')}</span><span>{t('col.received')}</span><span>{t('col.suggested')}</span><span />
                      </HeadRow>
                      {needs.map((r) => (
                        <BodyRow key={r.id} cols={NEEDS_COLS} min={64}>
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate font-semibold">{r.payer}</span>
                            <span className="truncate text-[12px] text-slate">{[methodLabel(r.method, t), r.provider === 'manual' || r.provider === 'log' ? null : providerLabel(r.provider), r.reference].filter(Boolean).join(' · ')}</span>
                          </span>
                          <span className="text-right font-semibold tabular-nums">{money(r.amountMinor, r.currency)}</span>
                          <span className="text-[13px] text-slate tabular-nums">{hm(r.paidAt)}</span>
                          {r.suggestion ? (
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="flex items-center gap-2 font-semibold"><span className="truncate">{r.suggestion.number}{r.suggestion.customer ? ` · ${r.suggestion.customer}` : ''}</span><Pill>{t('matchPct', { pct: r.suggestion.score })}</Pill></span>
                              <span className="text-[12px] text-slate">{reasonText(r.suggestion.reasons, t, (m) => money(m, r.currency), r.suggestion.balanceMinor)}</span>
                            </span>
                          ) : (
                            <span className="flex min-w-0 flex-col gap-0.5"><span className="text-slate">{t('noSuggestion')}</span><span className="text-[12px] text-slate">{t('noSuggestionHint')}</span></span>
                          )}
                          <span className="flex justify-end gap-2">
                            {r.suggestion ? <button type="button" className={relRowBtn} onClick={() => setMatching(r.id)}>{t('match')}</button> : <button type="button" className={relRowBtn} onClick={() => setMatching(r.id)}><SearchIcon size={16} aria-hidden />{t('findInvoice')}</button>}
                            <DropdownMenu
                              align="end"
                              trigger={<button type="button" aria-label={t('moreActions')} title={t('moreActions')} className="flex size-8 flex-none items-center justify-center rounded-[10px] text-slate-strong hover:bg-seg-track"><MoreIcon size={18} /></button>}
                              items={[{ label: t('copyReference'), onSelect: () => { void navigator.clipboard?.writeText(r.reference ?? ''); notify.success(t('copied')); } }]}
                            />
                          </span>
                        </BodyRow>
                      ))}
                    </div>
                  </div>
                </Surface>
              )}
              {(o?.matchedToday.length ?? 0) > 0 && listTable(t('matchedToday'), o!.matchedToday, { label: t('allCount', { count: s?.matchedToday.count ?? 0 }), onClick: () => setTab('today') })}
            </>
          ) : listed.isPending ? <Skeleton className="h-48 w-full" /> : !listed.data?.length ? (
            <Surface className="p-6"><EmptyState title={t('empty.title')} /></Surface>
          ) : listTable(t(`tab.${tab}`), listed.data)}
        </div>

        <div className="flex flex-col gap-5">
          <SideCard title={t('payout.title')}>
            <div className="flex justify-between text-md"><span className="text-slate-strong">{t('payout.gross')}</span><span className="tabular-nums">{po ? money(po.grossMinor) : '–'}</span></div>
            {po && BigInt(po.refundsMinor) > 0n && <div className="flex justify-between text-md"><span className="text-slate-strong">{t('payout.refunds')}</span><span className="tabular-nums">{`−${money(po.refundsMinor)}`}</span></div>}
            <div className="flex justify-between text-md"><span className="text-slate-strong">{t('payout.fees')}</span><span className="tabular-nums">{po ? `${BigInt(po.feesMinor) > 0n ? '−' : ''}${money(po.feesMinor)}` : '–'}</span></div>
            {bank && po ? (
              <>
                <div className="flex justify-between border-t border-divider pt-2 text-md font-semibold"><span className="text-ink">{t('payout.to', { bank: bank.bankName, last4: bank.accountLast4 })}</span><span className="tabular-nums">{money(po.netMinor)}</span></div>
                {po.arrivesAt && po.timeZone && <span className="text-[13px] text-slate">{t('payout.arrives', { when: arrivalText(po.arrivesAt, po.timeZone, f.locale) })}</span>}
                {po.feesUnknown && <span className="text-[13px] text-slate">{t('payout.feesUnknown')}</span>}
              </>
            ) : (
              <span className="text-[13px] text-slate">{isAdmin ? t('payout.setupAdmin') : t('payout.setup')}</span>
            )}
          </SideCard>
          <SideCard title={t('providers.title')} action={isAdmin ? <Link href={`/${tenant}/settings/payments`} className="text-[13px] font-semibold text-jade-link">{t('providers.manage')}</Link> : undefined}>
            {(o?.providers ?? []).map((p) => (
              <div key={p.provider} className="flex min-h-10 items-center gap-3 text-md">
                <span className="flex-1 font-medium">{providerLabel(p.provider)}</span>
                <Pill tone={p.connected ? 'jade' : 'neutral'}>{p.connected ? t('providers.live') : t('providers.off')}</Pill>
              </div>
            ))}
            <span className="text-[13px] leading-normal text-slate">{t('providers.note')}</span>
          </SideCard>
        </div>
      </div>

      {matching && <MatchPanel paymentId={matching} queue={needs.map((r) => r.id)} onClose={() => setMatching(null)} onSwitch={setMatching} />}
      <RecordPaymentDialog open={recording} onOpenChange={setRecording} />
      <PaymentLinkDialog open={linking} onOpenChange={setLinking} />
    </RelayPage>
  );
}
