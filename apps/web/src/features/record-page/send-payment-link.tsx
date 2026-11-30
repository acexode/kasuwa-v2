'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, Field, Input, PaymentsIcon, Select, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useCommerceAction, useRecords, type Money, type Row } from '@/features/catalog/commerce';
import { focusComposer } from './composer';
import { rpBtn } from './rp-ui';

type OpenInvoice = Row & { invoiceNumber: string | null; balanceDue: Money | null };
type Link = { id: string; url: string | null; reference: string };

/** Pure: the invoices of a contact that can still be paid (issued or part paid, with a balance). */
export const OPEN_INVOICE_FILTER = (personId: string) => ({ and: [{ contactId: { eq: personId } }, { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }] });

/** Header action: creates a hosted payment link for one of the contact's open invoices, then copies it or drops it into the WhatsApp composer. */
export function SendPaymentLinkButton({ personId, name, email }: { personId: string; name: string; email?: string }) {
  const t = useTranslations('contact360.payLink');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={rpBtn}><PaymentsIcon size={16} strokeWidth={2} aria-hidden />{t('action')}</button>
      {open && <SendPaymentLinkDialog open onOpenChange={setOpen} personId={personId} name={name} email={email} />}
    </>
  );
}

export function SendPaymentLinkDialog({ open, onOpenChange, personId, name, email: contactEmail }: { open: boolean; onOpenChange: (o: boolean) => void; personId: string; name: string; email?: string }) {
  const t = useTranslations('contact360.payLink');
  const fmt = useFormat();
  const invoices = useRecords<OpenInvoice>('invoice', { filter: OPEN_INVOICE_FILTER(personId), sort: 'createdAt:desc' });
  const [invoiceId, setInvoiceId] = useState('');
  const [email, setEmail] = useState(contactEmail ?? '');
  const [made, setMade] = useState<Link | null>(null);
  const chosen = invoices.data?.find((i) => i.id === invoiceId);
  const amount = chosen?.balanceDue ? fmt.money(chosen.balanceDue) : '';
  const create = useCommerceAction(
    () => api.post<{ data: Link }>('/payment-links', { invoiceId, email: email.trim() || undefined }),
    { onDone: (r) => setMade(r.data) },
  );
  const copy = () => { if (made?.url) void navigator.clipboard?.writeText(made.url).then(() => notify.success(t('copied')), (e) => notify.error(e)); };
  const whatsapp = () => {
    if (!made?.url) return;
    focusComposer('whatsapp', t('message', { name, amount, invoice: chosen?.invoiceNumber ?? '', url: made.url }));
    onOpenChange(false);
  };
  const none = !invoices.isPending && !invoices.error && (invoices.data?.length ?? 0) === 0;
  return (
    <Dialog
      open={open} onOpenChange={onOpenChange} title={t('title')} description={t('description', { name })} closeLabel={t('close')}
      footer={made
        ? <div className="flex gap-2"><Button variant="secondary" onClick={copy}>{t('copy')}</Button><Button variant="primary" onClick={whatsapp}>{t('whatsapp')}</Button></div>
        : <Button variant="primary" disabled={!invoiceId || create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button>}
    >
      <div className="flex flex-col gap-3">
        {invoices.isPending && <Skeleton className="h-9 w-full" />}
        {invoices.error && <Banner tone="danger">{t('loadFailed')}</Banner>}
        {none && <p className="m-0 text-[14px] text-slate-strong">{t('none', { name })}</p>}
        {!!invoices.data?.length && !made && (
          <>
            <Field label={t('invoice')}>
              {(id) => <Select id={id} value={invoiceId} placeholder={t('pick')} onValueChange={setInvoiceId} options={invoices.data.map((i) => ({ value: i.id, label: `${i.invoiceNumber ?? ''}${i.balanceDue ? ` · ${fmt.money(i.balanceDue)}` : ''}` }))} />}
            </Field>
            <Field label={t('email')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          </>
        )}
        {made && (
          <Field label={t('url')}>{(id) => <Input id={id} readOnly value={made.url ?? ''} onFocus={(e) => e.currentTarget.select()} />}</Field>
        )}
      </div>
    </Dialog>
  );
}
