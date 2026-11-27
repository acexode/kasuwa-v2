'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card, EmptyState, Skeleton, Tag } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { STATUS_COLOR, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';

type Invoice = Row & { invoiceNumber: string | null; kind: string; status: string; dueDate: string | null; total: Money | null; balanceDue: Money | null; companyId: string | null };
type Ageing = { totals: Record<string, Record<string, string>> };
const BUCKETS = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;

/** Receivables ageing per currency: money is never summed across currencies. */
function AgeingSummary() {
  const t = useTranslations('invoices');
  const f = useFormat();
  const ageing = useCommerceGet<Ageing>('/invoices/ageing');
  if (ageing.isLoading) return <Skeleton className="h-20" />;
  const currencies = Object.keys(ageing.data?.totals ?? {});
  if (!currencies.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {currencies.map((c) => (
        <div key={c} className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {BUCKETS.map((b) => (
            <Card key={b} className="p-3">
              <div className="text-xs text-fg-muted">{t(`ageing.${b}`)}</div>
              <div className="text-md font-semibold">{f.money({ amountMinor: ageing.data!.totals[c]![b] ?? '0', currencyCode: c })}</div>
            </Card>
          ))}
        </div>
      ))}
    </div>
  );
}

export function InvoicesPage() {
  const t = useTranslations('invoices');
  const f = useFormat();
  const tenant = getTenant();
  const invoices = useRecords<Invoice>('invoice', { sort: 'createdAt:desc' });
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <AgeingSummary />
      {invoices.isLoading ? <Skeleton className="h-32" /> : !invoices.data?.length ? <EmptyState title={t('empty')} /> : (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left text-fg-muted"><th className="py-2">{t('col.number')}</th><th>{t('col.status')}</th><th>{t('col.due')}</th><th className="text-right">{t('col.total')}</th><th className="text-right">{t('col.balance')}</th></tr></thead>
          <tbody>
            {invoices.data.map((i) => (
              <tr key={i.id} className="border-b border-border">
                <td className="py-2"><Link className="text-primary underline" href={`/${tenant}/invoices/${i.id}`}>{i.invoiceNumber ?? t('draft')}</Link>{i.kind === 'CREDIT_NOTE' && <Tag className="ml-2">{t('creditNote')}</Tag>}</td>
                <td><Tag color={STATUS_COLOR[i.status]}>{t(`status.${i.status}`)}</Tag></td>
                <td>{i.dueDate ? f.date(i.dueDate) : ''}</td>
                <td className="text-right">{i.total ? f.money(i.total) : '-'}</td>
                <td className="text-right">{i.balanceDue ? f.money(i.balanceDue) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
