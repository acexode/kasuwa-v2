'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useConfirm } from '@/shell/confirm';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { STATUS_COLOR, useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { PaymentLinkDialog } from './payment-link-dialog';

type Invoice = Row & {
  invoiceNumber: string | null; kind: string; status: string; currency: string; issueDate: string | null; dueDate: string | null; subtotal: Money | null; taxTotal: Money | null; whtTotal: Money | null;
  total: Money | null; amountPaid: Money | null; balanceDue: Money | null; irn: string | null; eInvoiceStatus: string; qrPayload: string | null; creditedInvoiceId: string | null;
};
type Line = Row & { description: string | null; quantity: string; unitPrice: Money | null; lineTotal: Money | null };
type Payment = Row & { amount: Money | null; provider: string; reference: string; status: string; paidAt: string | null; method: string | null };

export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('invoices');
  const f = useFormat();
  const confirm = useConfirm();
  const inv = useCommerceGet<Invoice>(`/records/invoice/${invoiceId}`);
  const lines = useRecords<Line>('invoiceLine', { filter: { invoiceId: { eq: invoiceId } }, sort: 'position:asc' });
  const payments = useRecords<Payment>('payment', { filter: { invoiceId: { eq: invoiceId } }, sort: 'createdAt:desc' });
  const [linkOpen, setLinkOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const issue = useCommerceAction(() => api.post(`/invoices/${invoiceId}/issue`), { success: t('issued') });
  const voidIt = useCommerceAction(() => api.post(`/invoices/${invoiceId}/void`), { success: t('voided') });
  const credit = useCommerceAction(() => api.post(`/invoices/${invoiceId}/credit-note`, {}), { success: t('creditCreated') });
  const einvoice = useCommerceAction(() => api.post(`/invoices/${invoiceId}/einvoice`), { success: t('einvoiceDone') });
  const pay = useCommerceAction(() => api.post(`/invoices/${invoiceId}/payments`, { amountMinor: String(Math.round(Number(amount) * 100)), method: 'bank_transfer' }), { success: t('paymentRecorded'), onDone: () => setAmount('') });

  if (inv.isLoading || !inv.data) return <Skeleton className="m-6 h-64" />;
  const i = inv.data;
  const open = i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID';
  const m = (v: Money | null) => (v ? f.money(v) : '-');
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{i.invoiceNumber ?? t('draft')}</span></BreadcrumbSlot>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{i.kind === 'CREDIT_NOTE' ? t('creditNote') : t('invoice')} {i.invoiceNumber ?? t('draft')}</h1>
        <Tag color={STATUS_COLOR[i.status]}>{t(`status.${i.status}`)}</Tag>
        {i.dueDate && <span className="text-sm text-fg-muted">{t('dueOn', { date: f.date(i.dueDate) })}</span>}
      </div>
      {i.irn && <Banner tone="success" title={t('einvoice.title')}>{t('einvoice.irn', { irn: i.irn })}</Banner>}

      <Card className="p-4">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left text-fg-muted"><th className="py-2">{t('line.item')}</th><th>{t('line.qty')}</th><th className="text-right">{t('line.unit')}</th><th className="text-right">{t('line.total')}</th></tr></thead>
          <tbody>{lines.data?.map((l) => <tr key={l.id} className="border-b border-border"><td className="py-1">{l.description}</td><td>{l.quantity}</td><td className="text-right">{m(l.unitPrice)}</td><td className="text-right">{m(l.lineTotal)}</td></tr>)}</tbody>
        </table>
        <dl className="mt-3 ml-auto grid max-w-xs grid-cols-2 gap-1 text-sm">
          <dt>{t('totals.subtotal')}</dt><dd className="text-right">{m(i.subtotal)}</dd>
          <dt>{t('totals.tax')}</dt><dd className="text-right">{m(i.taxTotal)}</dd>
          {i.whtTotal && i.whtTotal.amountMinor !== '0' && <><dt>{t('totals.wht')}</dt><dd className="text-right">{m(i.whtTotal)}</dd></>}
          <dt className="font-semibold">{t('totals.total')}</dt><dd className="text-right font-semibold">{m(i.total)}</dd>
          <dt>{t('totals.paid')}</dt><dd className="text-right">{m(i.amountPaid)}</dd>
          <dt className="font-semibold">{t('totals.balance')}</dt><dd className="text-right font-semibold" data-testid="balance">{m(i.balanceDue)}</dd>
        </dl>
      </Card>

      <div className="flex flex-wrap items-end gap-2">
        {i.status === 'DRAFT' && <Button variant="primary" disabled={issue.isPending} onClick={() => issue.mutate(undefined)}>{t('actions.issue')}</Button>}
        {open && i.kind === 'INVOICE' && <Button variant="primary" onClick={() => setLinkOpen(true)}>{t('actions.paymentLink')}</Button>}
        {open && i.kind === 'INVOICE' && <Button variant="secondary" onClick={() => credit.mutate(undefined)}>{t('actions.creditNote')}</Button>}
        {i.status !== 'DRAFT' && i.status !== 'VOID' && !i.irn && <Button variant="secondary" onClick={() => einvoice.mutate(undefined)}>{t('actions.einvoice')}</Button>}
        {open && <Button variant="danger" onClick={async () => { if (await confirm({ title: t('voidConfirm'), danger: true })) voidIt.mutate(undefined); }}>{t('actions.void')}</Button>}
      </div>

      {open && i.kind === 'INVOICE' && (
        <Card className="flex flex-wrap items-end gap-2 p-4">
          <Field label={t('manual.amount', { currency: i.currency })}>{(id) => <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Button disabled={!Number(amount) || pay.isPending} onClick={() => pay.mutate(undefined)}>{t('manual.record')}</Button>
        </Card>
      )}

      <Card className="p-4">
        <h2 className="mb-2 font-semibold">{t('payments')}</h2>
        {!payments.data?.length ? <p className="text-sm text-fg-muted">{t('noPayments')}</p> : (
          <ul className="divide-y divide-border text-sm">
            {payments.data.map((p) => <li key={p.id} className="flex justify-between py-1"><span>{p.provider} · {p.reference}</span><span><Tag color={STATUS_COLOR[p.status]}>{t(`paymentStatus.${p.status}`)}</Tag> {m(p.amount)}</span></li>)}
          </ul>
        )}
      </Card>
      {i.balanceDue && <PaymentLinkDialog open={linkOpen} onOpenChange={setLinkOpen} target={{ invoiceId }} balance={i.balanceDue} />}
    </div>
  );
}
