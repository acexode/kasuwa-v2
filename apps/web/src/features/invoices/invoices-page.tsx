'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { CalendarIcon, Checkbox, DownloadIcon, DropdownMenu, EmptyState, PlusIcon, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BodyRow, Crumbs, FilterChip, HeadRow, Pill, RelayHeader, RelayPage, RelayTabs, SearchBox, StatCards, Surface, monoCls, relBtn, relPrimary, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { shortDay } from '@/features/relay/detail-ui';
import { NewInvoicePanel } from './new-invoice-panel';
import { methodKind, type InvoiceOverview, type InvoiceRow } from './types';
import { useSendReminder } from './use-reminder';

const COLS = '40px 112px minmax(0,1.3fr) 72px 120px 112px 136px 136px minmax(0,1fr) 120px';
const TONE: Record<InvoiceRow['display'], PillTone> = { DRAFT: 'neutral', UNPAID: 'neutral', OVERDUE: 'critical', PARTLY_PAID: 'champagne', PAID: 'jade', VOID: 'neutral' };
const AGEING = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;
const AGEING_BAR = ['bg-jade', 'bg-champagne', 'bg-ring-control', 'bg-ring-control', 'bg-ring-control'] as const;
type Tab = 'all' | 'drafts' | 'unpaid' | 'overdue' | 'paid';
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Invoices: what is owed and by whom first (tiles and ageing), then every invoice with its latest activity and the next sensible action. */
export function InvoicesPage() {
  const t = useTranslations('invoiceDoc');
  const tw = useTranslations('w24a.ageing');
  const f = useFormat();
  const tenant = getTenant();
  const reminder = useSendReminder();
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [customer, setCustomer] = useState('');
  const [issued, setIssued] = useState('');
  const [due, setDue] = useState('');
  const [owner, setOwner] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);

  const overview = useQuery({ queryKey: qk(tenant, 'commerce', 'invoices', 'overview'), queryFn: async () => (await api.get<{ data: InvoiceOverview }>('/invoices/overview')).data });
  const o = overview.data;
  const money = (minor: string | bigint, currency?: string) => f.money({ amountMinor: String(minor), currencyCode: currency ?? o?.currency ?? f.currency });

  const rows = useMemo(() => {
    const now = new Date();
    const text = q.trim().toLowerCase();
    const digits = text.replace(/\D/g, '');
    const issuedFrom = issued === 'month' ? isoDay(new Date(now.getFullYear(), now.getMonth(), 1)) : issued === '30' ? isoDay(new Date(now.getTime() - 30 * 86_400_000)) : issued === '90' ? isoDay(new Date(now.getTime() - 90 * 86_400_000)) : '';
    return (o?.rows ?? []).filter((r) => {
      if (tab === 'drafts' && r.display !== 'DRAFT') return false;
      if (tab === 'unpaid' && !['UNPAID', 'PARTLY_PAID', 'OVERDUE'].includes(r.display)) return false;
      if (tab === 'overdue' && r.display !== 'OVERDUE') return false;
      if (tab === 'paid' && r.display !== 'PAID') return false;
      if (customer && r.customerId !== customer) return false;
      if (owner && r.owner !== owner) return false;
      if (issuedFrom && (!r.issueDate || r.issueDate < issuedFrom)) return false;
      if (due === 'late' && r.display !== 'OVERDUE') return false;
      if (due === 'week' && !(r.daysToDue !== null && r.daysToDue >= 0 && r.daysToDue <= 7 && r.display !== 'PAID')) return false;
      if (due === 'month' && !(r.daysToDue !== null && r.daysToDue >= 0 && r.daysToDue <= 30 && r.display !== 'PAID')) return false;
      if (text && !((r.number ?? '').toLowerCase().includes(text) || (r.customer ?? '').toLowerCase().includes(text) || (r.contact ?? '').toLowerCase().includes(text) || (digits && r.totalMinor.includes(digits)))) return false;
      return true;
    });
  }, [o, tab, q, customer, owner, issued, due]);

  const customers = useMemo(() => [...new Map((o?.rows ?? []).filter((r) => r.customerId).map((r) => [r.customerId!, r.customer ?? ''])).entries()].map(([value, label]) => ({ value, label })), [o]);
  const owners = useMemo(() => [...new Set((o?.rows ?? []).map((r) => r.owner).filter((v): v is string => !!v))].map((v) => ({ value: v, label: v })), [o]);

  const latestText = (r: InvoiceRow) => {
    const when = r.latest.at ? shortDay(r.latest.at, f.locale, f.timeZone) : '';
    if (r.latest.kind === 'notSent') return t('latest.notSent');
    if (r.latest.kind === 'sent') return t('latest.sent', { date: when });
    if (r.latest.kind === 'reminded') return t('latest.reminded', { date: when });
    if (r.latest.kind === 'part') return t('latest.part', { pct: r.paidPct, date: when });
    const kind = methodKind(r.latest.method);
    return `${kind === 'other' ? (r.latest.method ?? '').replace(/^./, (c) => c.toUpperCase()) : t(`latest.method.${kind}`)} · ${when}`;
  };

  const exportCsv = () => {
    const chosen = picked.size ? rows.filter((r) => picked.has(r.id)) : rows;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const head = [t('col.number'), t('col.customer'), t('col.issued'), t('col.due'), t('col.status'), t('col.total'), t('col.balance')];
    const lines = chosen.map((r) => [r.number ?? '', r.customer ?? '', r.issueDate ?? '', r.dueDate ?? '', t(`status.${r.display}`), String(Number(r.totalMinor) / 100), String(Number(r.balanceMinor) / 100)].map(esc).join(','));
    const url = URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: 'invoices.csv' }).click();
    URL.revokeObjectURL(url);
    notify.success(t('exported'));
  };

  const s = o?.stats;
  const ageing = o?.ageing;
  const ageTotal = ageing ? AGEING.reduce((sum, k) => sum + Number(ageing[k]), 0) : 0;
  const tabs = [
    { key: 'all', label: t('tab.all'), count: o?.tabs.all },
    { key: 'drafts', label: t('tab.drafts'), count: o?.tabs.drafts },
    { key: 'unpaid', label: t('tab.unpaid'), count: o?.tabs.unpaid },
    { key: 'overdue', label: t('tab.overdue'), count: o?.tabs.overdue },
    { key: 'paid', label: t('tab.paid'), count: o?.tabs.paid },
  ];
  const reminderMenu = (r: InvoiceRow) => {
    const input = { id: r.id, number: r.number, contact: r.contact, amount: money(r.balanceMinor, r.currency), dueDate: r.dueDate };
    return [
      { label: t('action.viaWhatsapp'), onSelect: () => reminder.send(input, 'whatsapp') },
      { label: t('action.viaEmail'), onSelect: () => reminder.send(input, 'email') },
    ];
  };

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader
        title={t('title')}
        count={o?.tabs.all}
        subtitle={s ? t('subtitle', { amount: money(s.outstanding.amountMinor), count: s.outstanding.count, late: s.overdue.count }) : ' '}
        actions={
          <>
            <Link href={`/${tenant}/invoices/ageing`} className={`${relBtn} no-underline`}>{tw('open')}</Link>
            <button type="button" className={relBtn} onClick={exportCsv}><DownloadIcon size={16} strokeWidth={2} aria-hidden />{t('export')}</button>
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} strokeWidth={2} aria-hidden />{t('new')}</button>
          </>
        }
      />
      <StatCards
        items={[
          { key: 'out', label: t('stat.outstanding'), value: s ? money(s.outstanding.amountMinor) : '–', sub: s ? t('stat.outstandingSub', { count: s.outstanding.count, currency: o!.currency }) : ' ' },
          { key: 'late', label: t('stat.overdue'), value: s ? money(s.overdue.amountMinor) : '–', attention: !!s && s.overdue.count > 0, sub: s ? (s.overdue.count ? t('stat.overdueSub', { count: s.overdue.count, who: s.overdue.topCustomer ?? '' }) : t('stat.overdueNone')) : ' ' },
          { key: 'col', label: t('stat.collected'), value: s ? money(s.collected.amountMinor) : '–', sub: s ? (s.collected.avgDays === null ? t('stat.collectedSubNoAvg', { count: s.collected.count }) : t('stat.collectedSub', { count: s.collected.count, days: s.collected.avgDays })) : ' ' },
          { key: 'dr', label: t('stat.drafts'), value: s ? money(s.drafts.amountMinor) : '–', sub: s ? t('stat.draftsSub', { count: s.drafts.count }) : ' ' },
        ]}
      />
      <section aria-label={t('ageing.title')} className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-baseline justify-between gap-3 max-sm:flex-col">
          <h2 className="m-0 text-lg font-semibold">{t('ageing.title')}</h2>
          <span className="text-[13px] text-slate">{t('ageing.note')}</span>
        </div>
        <div className="flex h-3 gap-0.5 overflow-hidden rounded-[3px]" role="img" aria-label={t('ageing.title')}>
          {ageing && AGEING.map((k, i) => (Number(ageing[k]) > 0 ? <span key={k} className={AGEING_BAR[i]} style={{ flex: Number(ageing[k]) }} /> : null))}
          {ageTotal === 0 && <span className="flex-1 bg-divider" />}
        </div>
        <div className="grid grid-cols-5 gap-4 max-sm:grid-cols-2">
          {AGEING.map((k, i) => {
            const v = ageing?.[k] ?? '0';
            return (
              <div key={k} className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5 text-[13px] text-slate-strong"><span aria-hidden className={`size-2 rounded-[2px] ${AGEING_BAR[i]}`} />{t(`ageing.${k}`)}</span>
                <span className={`text-lg font-semibold tabular-nums ${Number(v) > 0 ? 'text-ink' : 'text-slate'}`}>{money(v)}</span>
              </div>
            );
          })}
        </div>
      </section>
      <RelayTabs label={t('title')} tabs={tabs} value={tab} onChange={(k) => setTab(k as Tab)} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={t('search')} />
        <FilterChip label={t('filter.customer')} value={customer} options={customers} onChange={setCustomer} anyLabel={t('filter.any')} prefix={false} />
        <FilterChip label={t('filter.issued')} value={issued} icon={<CalendarIcon size={14} strokeWidth={2} aria-hidden />} options={[{ value: 'month', label: t('range.month') }, { value: '30', label: t('range.d30') }, { value: '90', label: t('range.d90') }]} onChange={setIssued} anyLabel={t('filter.any')} prefix={false} />
        <FilterChip label={t('filter.due')} value={due} icon={<CalendarIcon size={14} strokeWidth={2} aria-hidden />} options={[{ value: 'late', label: t('range.late') }, { value: 'week', label: t('range.week') }, { value: 'month', label: t('range.nextMonth') }]} onChange={setDue} anyLabel={t('filter.any')} prefix={false} />
        <FilterChip label={t('filter.owner')} value={owner} options={owners} onChange={setOwner} anyLabel={t('filter.any')} prefix={false} />
        <span className="flex-1" />
        <span className="text-[13px] text-slate">{t('sorted')}</span>
      </div>
      <Surface>
        {overview.isLoading ? <Skeleton className="m-4 h-40" /> : !rows.length ? (
          <EmptyState title={o?.tabs.all ? t('emptyFiltered') : t('empty')} />
        ) : (
          <div role="grid" className="overflow-x-auto">
            <div className="min-w-[1100px]">
              <HeadRow cols={COLS}>
                <span />
                <span>{t('col.number')}</span><span>{t('col.customer')}</span><span>{t('col.issued')}</span><span>{t('col.due')}</span><span>{t('col.status')}</span>
                <span className="text-right">{t('col.total')}</span><span className="text-right">{t('col.balance')}</span><span>{t('col.latest')}</span><span />
              </HeadRow>
              {rows.map((r) => {
                const open = r.display !== 'PAID' && r.display !== 'VOID';
                return (
                  <BodyRow key={r.id} cols={COLS} min={60} className={r.display === 'OVERDUE' ? 'shadow-[inset_2px_0_0_var(--k-status-critical)]' : undefined}>
                    <span><Checkbox look="table" aria-label={t('select', { number: r.number ?? t('notNumbered') })} checked={picked.has(r.id)} onCheckedChange={(c) => setPicked((cur) => { const n = new Set(cur); if (c === true) n.add(r.id); else n.delete(r.id); return n; })} /></span>
                    {r.number ? <Link href={`/${tenant}/invoices/${r.id}`} className={`${monoCls} text-jade-link no-underline hover:underline`}>{r.number}</Link> : <Link href={`/${tenant}/invoices/${r.id}`} className="text-[13px] text-slate no-underline hover:underline">{t('notNumbered')}</Link>}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-semibold">{r.customer ?? '–'}</span>
                      {r.contact && <span className="truncate text-[12px] text-slate">{r.contact}</span>}
                    </span>
                    <span className="text-[13px] text-slate-strong tabular-nums">{r.issueDate ? shortDay(r.issueDate, f.locale) : '—'}</span>
                    <span className="flex flex-col">
                      <span className="tabular-nums">{r.dueDate ? shortDay(r.dueDate, f.locale) : '—'}</span>
                      {open && r.daysToDue !== null && (r.display === 'OVERDUE'
                        ? <span className="text-[12px] font-semibold text-status-critical-text">{t('due.late', { count: Math.max(1, -r.daysToDue) })}</span>
                        : r.daysToDue >= 0 ? <span className="text-[12px] text-slate">{(r.daysToDue === 0 ? t('due.today') : t('due.in', { count: r.daysToDue }))}</span> : null)}
                    </span>
                    <Pill tone={TONE[r.display]}>{t(`status.${r.display}`)}</Pill>
                    <span className="text-right tabular-nums">{money(r.totalMinor, r.currency)}</span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="font-semibold tabular-nums">{money(r.balanceMinor, r.currency)}</span>
                      {r.display === 'PARTLY_PAID' && <span className="block h-1 w-[72px] rounded-[2px] bg-divider"><span className="block h-full rounded-[2px] bg-jade" style={{ width: `${r.paidPct}%` }} /></span>}
                    </span>
                    <span className="truncate text-[13px] text-slate-strong">{latestText(r)}</span>
                    <span className="flex justify-end">
                      {r.display === 'DRAFT' && <Link href={`/${tenant}/invoices/${r.id}`} className={`${relRowBtn} no-underline`}>{t('action.review')}</Link>}
                      {(r.display === 'OVERDUE' || r.display === 'UNPAID') && (
                        <DropdownMenu align="end" trigger={<button type="button" className={relRowBtn} disabled={reminder.pending}>{t('action.remind')}</button>} items={reminderMenu(r)} />
                      )}
                      {r.display === 'PARTLY_PAID' && <Link href={`/${tenant}/invoices/${r.id}?record=1`} className={`${relRowBtn} no-underline`}>{t('action.record')}</Link>}
                    </span>
                  </BodyRow>
                );
              })}
              {o && (
                <div className="grid h-12 items-center gap-3 bg-surface-sunken px-4 text-[14px] font-semibold" style={{ gridTemplateColumns: COLS }}>
                  <span />
                  <span className="col-span-4">{t('footer', { count: o.footer.sentCount })}</span>
                  <span />
                  <span className="text-right tabular-nums">{money(o.footer.totalMinor)}</span>
                  <span className="text-right tabular-nums">{money(o.footer.balanceMinor)}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </Surface>
      <NewInvoicePanel open={creating} onOpenChange={setCreating} />
    </RelayPage>
  );
}
