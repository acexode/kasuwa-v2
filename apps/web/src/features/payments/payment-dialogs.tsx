'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, Field, Input, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { useCommerceAction, useRecords, type Money, type Row } from '@/features/catalog/commerce';

type OpenInvoice = Row & { invoiceNumber: string | null; balanceDue: Money | null };
const METHODS = ['bank_transfer', 'cash', 'cheque', 'card', 'ussd'] as const;

/** Money that arrived outside a gateway (a bank transfer), recorded so it can be matched to an invoice. */
export function RecordPaymentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('payments');
  const [payer, setPayer] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<(typeof METHODS)[number]>('bank_transfer');
  const [reference, setReference] = useState('');
  const [narration, setNarration] = useState('');
  const minor = /^\d+(\.\d{1,2})?$/.test(amount.replace(/,/g, '')) ? String(Math.round(Number(amount.replace(/,/g, '')) * 100)) : null;
  const save = useCommerceAction(
    () => api.post('/payments/record', { amountMinor: minor, payerName: payer.trim(), method, reference: reference.trim() || undefined, narration: narration.trim() || undefined }),
    { success: t('recordDialog.saved'), onDone: () => { setPayer(''); setAmount(''); setReference(''); setNarration(''); onOpenChange(false); } },
  );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('recordDialog.title')}
      description={t('recordDialog.hint')}
      closeLabel={t('panel.close')}
      footer={<Button variant="primary" disabled={!payer.trim() || !minor || Number(minor) <= 0 || save.isPending} onClick={() => save.mutate(undefined)}>{t('recordDialog.save')}</Button>}
    >
      <div className="flex flex-col gap-3">
        <Field label={t('recordDialog.payer')}>{(id) => <Input id={id} value={payer} onChange={(e) => setPayer(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('col.amount')}>{(id) => <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Field label={t('col.method')}>{(id) => <Select id={id} value={method} onValueChange={(v) => setMethod(v as (typeof METHODS)[number])} options={METHODS.map((m) => ({ value: m, label: t(`method.${m}`) }))} />}</Field>
        </div>
        <Field label={t('col.reference')}>{(id) => <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} />}</Field>
        <Field label={t('recordDialog.narration')}>{(id) => <Input id={id} value={narration} onChange={(e) => setNarration(e.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}

/** Creates a hosted payment link for an open invoice and shows it to copy. */
export function PaymentLinkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('payments');
  const invoices = useRecords<OpenInvoice>('invoice', { filter: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, sort: 'createdAt:desc' });
  const [invoiceId, setInvoiceId] = useState('');
  const [email, setEmail] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const create = useCommerceAction(
    () => api.post<{ data: { url: string | null } }>('/payment-links', { invoiceId, email: email.trim() || undefined }),
    { onDone: (r) => setUrl(r.data.url) },
  );
  const close = (o: boolean) => { if (!o) { setUrl(null); setInvoiceId(''); setEmail(''); } onOpenChange(o); };
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t('linkDialog.title')}
      description={t('linkDialog.hint')}
      closeLabel={t('panel.close')}
      footer={url ? <Button variant="primary" onClick={() => { void navigator.clipboard?.writeText(url); notify.success(t('copied')); }}>{t('linkDialog.copy')}</Button> : <Button variant="primary" disabled={!invoiceId || create.isPending} onClick={() => create.mutate(undefined)}>{t('linkDialog.create')}</Button>}
    >
      <div className="flex flex-col gap-3">
        <Field label={t('col.invoice')}>
          {(id) => <Select id={id} value={invoiceId} placeholder={t('linkDialog.pick')} onValueChange={setInvoiceId} options={(invoices.data ?? []).map((i) => ({ value: i.id, label: `${i.invoiceNumber ?? ''}${i.balanceDue ? ` · ${(Number(i.balanceDue.amountMinor) / 100).toLocaleString()} ${i.balanceDue.currencyCode}` : ''}` }))} />}
        </Field>
        <Field label={t('linkDialog.email')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        {url && <Input readOnly value={url} aria-label={t('linkDialog.url')} onFocus={(e) => e.currentTarget.select()} />}
      </div>
    </Dialog>
  );
}
