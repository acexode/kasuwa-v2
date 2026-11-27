'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, CurrencyInput, Dialog, Field, Input, Select, type MoneyValue } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useCommerceAction, type Money } from '@/features/catalog/commerce';

type Link = { id: string; url: string; reference: string; provider: string; amount: Money };

/** Creates a payment link for an invoice (or quote) and shows the URL to copy. Amount defaults to the full balance. */
export function PaymentLinkDialog({ open, onOpenChange, target, balance }: { open: boolean; onOpenChange: (o: boolean) => void; target: { invoiceId?: string; quoteId?: string }; balance: Money }) {
  const t = useTranslations('invoices.link');
  const [provider, setProvider] = useState('');
  const [email, setEmail] = useState('');
  const [amount, setAmount] = useState<MoneyValue>(null);
  const [made, setMade] = useState<Link | null>(null);
  const create = useCommerceAction(
    () => api.post<{ data: Link }>('/payment-links', { ...target, provider: provider || undefined, email: email || undefined, amountMinor: amount?.amountMinor }),
    { onDone: (r) => setMade(r.data) },
  );
  const close = (o: boolean) => {
    if (!o) { setMade(null); setAmount(null); }
    onOpenChange(o);
  };
  return (
    <Dialog
      open={open} onOpenChange={close} title={t('title')} description={t('description')} closeLabel={t('close')}
      footer={made ? <Button onClick={() => close(false)}>{t('done')}</Button> : <Button variant="primary" disabled={create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button>}
    >
      {made ? (
        <div className="flex flex-col gap-2">
          <Field label={t('url')}>{(id) => <Input id={id} readOnly value={made.url} onFocus={(e) => e.currentTarget.select()} />}</Field>
          <p className="text-sm text-fg-muted">{t('reference', { reference: made.reference })}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label={t('provider')}>
            {(id) => <Select id={id} value={provider} placeholder={t('defaultProvider')} onValueChange={setProvider} options={['log', 'paystack', 'flutterwave'].map((p) => ({ value: p, label: t(`providers.${p}`) }))} />}
          </Field>
          <Field label={t('amount')} hint={t('amountHint')}>{(id) => <CurrencyInput id={id} value={amount} defaultCurrency={balance.currencyCode} currencies={[balance.currencyCode]} onValueChange={setAmount} />}</Field>
          <Field label={t('email')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        </div>
      )}
    </Dialog>
  );
}
