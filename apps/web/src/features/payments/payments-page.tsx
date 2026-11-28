'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Breadcrumb, Button, Card, CardIcon, EmptyState, Field, Input, InvoicesIcon, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useTitle } from '@/features/fields/titles';
import { Fig, PageHead, TabStrip } from '@/features/sales/page-head';
import { STATUS_COLOR, useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';

type Payment = Row & { amount: Money | null; provider: string; reference: string; status: string; method: string | null; paidAt: string | null; invoiceId: string | null; payerEmail?: string | null };
type Provider = { provider: string; configured: boolean; isActive: boolean; publicKey: string | null };

function Providers() {
  const t = useTranslations('payments.providers');
  const providers = useCommerceGet<Provider[]>('/payments/providers');
  const [provider, setProvider] = useState('paystack');
  const [secret, setSecret] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const save = useCommerceAction(() => api.put(`/payments/providers/${provider}`, { secret, publicKey: publicKey || undefined }), { success: t('saved'), onDone: () => { setSecret(''); setPublicKey(''); } });
  // The list is admin-only: members get a 403 and simply do not see the section.
  if (providers.isError) return null;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="font-semibold">{t('title')}</h2>
      <p className="text-sm text-fg-muted">{t('hint')}</p>
      <ul className="flex flex-wrap gap-2">{providers.data?.map((p) => <li key={p.provider}><Tag color={p.configured ? 'green' : 'gray'}>{p.provider}{p.configured ? '' : ` · ${t('notConfigured')}`}</Tag></li>)}</ul>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('provider')}>{(id) => <Select id={id} value={provider} onValueChange={setProvider} options={['paystack', 'flutterwave', 'log'].map((p) => ({ value: p, label: p }))} />}</Field>
        <Field label={t('secret')}>{(id) => <Input id={id} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
        <Field label={t('publicKey')}>{(id) => <Input id={id} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />}</Field>
        <Button variant="primary" disabled={!secret || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button>
      </div>
    </Card>
  );
}

const sameDay = (iso: string, now: Date) => new Date(iso).toDateString() === now.toDateString();

function InvoiceRef({ id }: { id: string }) {
  const title = useTitle({ kind: 'record', object: 'invoice' }, id);
  return (
    <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold">
      <span aria-hidden className="flex size-5 flex-none items-center justify-center rounded-[5px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><InvoicesIcon size={12} /></span>
      {title.data?.label ?? '…'}
    </span>
  );
}

const COLS = 'grid grid-cols-[88px_150px_minmax(0,1fr)_150px_220px_104px]';

/** Payments reconciliation: receipts by day, matched to invoices where the gateway or webhook linked one. */
export function PaymentsPage() {
  const t = useTranslations('payments');
  const tViews = useTranslations('views');
  const f = useFormat();
  const payments = useRecords<Payment>('payment', { sort: 'createdAt:desc' });
  const [tab, setTab] = useState('today');
  const all = payments.data ?? [];
  const now = new Date();
  const when = (p: Payment) => (p.paidAt ?? (p.createdAt as string | undefined) ?? null);
  const inMonth = (w: string | null) => !!w && new Date(w).getMonth() === now.getMonth() && new Date(w).getFullYear() === now.getFullYear();
  const groups: Record<string, Payment[]> = {
    unmatched: all.filter((p) => !p.invoiceId && p.status === 'SUCCEEDED'),
    today: all.filter((p) => { const w = when(p); return !!w && sameDay(w, now); }),
    month: all.filter((p) => inMonth(when(p))),
    refunds: all.filter((p) => p.status === 'REFUNDED'),
  };
  const rows = groups[tab] ?? [];
  const minor = (list: Payment[]) => list.reduce((n, p) => n + BigInt(p.amount?.amountMinor ?? '0'), 0n);
  const cur = all.find((p) => p.amount)?.amount?.currencyCode ?? 'NGN';
  const money = (m: bigint) => f.money({ amountMinor: m.toString(), currencyCode: cur });
  const today = groups.today!.filter((p) => p.status === 'SUCCEEDED');
  const unmatchedToday = today.filter((p) => !p.invoiceId);
  return (
    <div className="flex min-h-full flex-col bg-surface">
      <BreadcrumbSlot><Breadcrumb items={[{ label: t('title') }, { label: t(`ui.tab.${tab}`) }]} navLabel={tViews('breadcrumb')} /></BreadcrumbSlot>
      <PageHead
        eyebrow={t('ui.eyebrow')}
        title={t('title')}
        actions={<AskAiButton />}
        summary={<>{t('ui.receivedToday')} <Fig>{money(minor(today))}</Fig> · {t('ui.matched')} <Fig>{money(minor(today.filter((p) => p.invoiceId)))}</Fig> · <Fig tone="warn">{t('ui.unmatchedSummary', { count: unmatchedToday.length, amount: money(minor(unmatchedToday)) })}</Fig></>}
      />
      <TabStrip
        label={t('title')}
        value={tab}
        onChange={setTab}
        tabs={[{ key: 'unmatched', label: t('ui.tab.unmatched'), count: groups.unmatched!.length }, { key: 'today', label: t('ui.tab.today'), count: groups.today!.length }, { key: 'month', label: t('ui.tab.month'), count: groups.month!.length }, { key: 'refunds', label: t('ui.tab.refunds'), count: groups.refunds!.length }]}
      />
      <div className="pt-3">
        {payments.isLoading ? <Skeleton className="mx-6 h-32" /> : !rows.length ? <div className="px-6"><EmptyState title={t('empty')} /></div> : (
          <div role="grid" className="border-t border-ring">
            <div role="row" className={`${COLS} border-b border-ring bg-surface-sunken text-[12px] font-medium tracking-[0.06em] text-slate uppercase`}>
              <span className="flex h-[34px] items-center pr-3 pl-4">{t('ui.time')}</span>
              <span className="flex h-[34px] items-center px-3">{t('col.provider')}</span>
              <span className="flex h-[34px] items-center px-3">{t('col.reference')}</span>
              <span className="flex h-[34px] items-center justify-end px-3">{t('col.amount')}</span>
              <span className="flex h-[34px] items-center px-3">{t('ui.matchedTo')}</span>
              <span className="flex h-[34px] items-center px-3">{t('col.status')}</span>
            </div>
            {rows.map((p) => {
              const un = !p.invoiceId && p.status === 'SUCCEEDED';
              const w = when(p);
              return (
                <div key={p.id} role="row" className={`${COLS} items-center border-b border-divider ${un ? 'bg-champagne-tint shadow-[inset_3px_0_0_var(--k-champagne)]' : ''}`}>
                  <span className="py-3 pr-3 pl-4 text-[13px] whitespace-nowrap text-slate-strong tabular-nums">{w ? f.time(w) : ''}</span>
                  <span className="flex items-center gap-2 px-3 text-[14px]"><CardIcon size={16} aria-hidden className="text-slate-strong" />{p.provider}</span>
                  <span className="flex min-w-0 flex-col px-3 py-2.5">
                    <span className="truncate text-[14px] font-semibold">{p.payerEmail ?? p.reference}</span>
                    <span className="truncate font-mono text-[11px] text-slate">{p.reference}</span>
                  </span>
                  <span className="px-3 text-right text-[14px] font-semibold tabular-nums">{p.amount ? f.money(p.amount) : '–'}</span>
                  <span className="px-3 text-[14px]">{p.invoiceId ? <InvoiceRef id={p.invoiceId} /> : un ? <span className="font-semibold text-champagne-text">{t('ui.unmatched')}</span> : null}</span>
                  <span className="px-3 text-[13px]"><Tag color={STATUS_COLOR[p.status]}>{t(`status.${p.status}`)}</Tag></span>
                </div>
              );
            })}
            <div className={`${COLS} items-center bg-surface-sunken py-2.5 text-[13px] text-slate-strong`}>
              <span className="col-span-3 pl-4">{t('ui.count', { count: rows.length })}</span>
              <span className="px-3 text-right font-semibold text-ink tabular-nums">{money(minor(rows))}</span>
            </div>
          </div>
        )}
      </div>
      <div className="p-6"><Providers /></div>
    </div>
  );
}
