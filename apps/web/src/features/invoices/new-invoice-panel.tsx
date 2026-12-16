'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DatePicker, PlusIcon, Select, Sheet } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { relBtn, relPrimary } from '@/features/relay/relay-ui';
import { parseAmount } from '@/features/catalog/product-panel';
import { useCommerceAction, useCommerceGet, useRecords, type Row } from '@/features/catalog/commerce';
import { dueFrom, daysOf, TermsField, termsBody, termsFromDays, type Terms } from './payment-terms';

type Company = Row & { name: string };
type Person = Row & { name: { firstName?: string; lastName?: string } | null; companyId: string | null };
type Line = { key: number; description: string; qty: string; price: string };
type Settings = { defaultCurrency: string; paymentTermsDays?: number };

const fieldBox = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';
const labelCls = 'text-[13px] font-medium';
const inputCls = 'min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate';
let seq = 0;
const blank = (): Line => ({ key: seq++, description: '', qty: '1', price: '' });

/** New invoice side panel: who is billed, when it falls due and the lines. The invoice is created as a draft and opens on its own page. */
export function NewInvoicePanel({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('invoiceDoc');
  const f = useFormat();
  const companies = useRecords<Company>('company', { sort: 'name:asc' });
  const people = useRecords<Person>('person', { sort: 'createdAt:desc' });
  const settings = useCommerceGet<Settings>('/commerce/settings');
  const [companyId, setCompanyId] = useState('');
  const [contactId, setContactId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [po, setPo] = useState('');
  const [terms, setTerms] = useState<Terms | null>(null);
  const [lines, setLines] = useState<Line[]>([blank()]);
  const currency = settings.data?.defaultCurrency ?? f.currency;
  const chosen = terms ?? termsFromDays(settings.data?.paymentTermsDays);
  const termDays = daysOf(chosen);
  // The due date follows the terms until someone types one in.
  const shownDue = dueDate || (termDays === null ? '' : dueFrom(termDays));
  const contacts = (people.data ?? []).filter((p) => !companyId || p.companyId === companyId);
  const parsed = lines.map((l) => ({ l, minor: parseAmount(l.price), qty: Number(l.qty) }));
  const valid = !!companyId && termDays !== null && parsed.some((p) => p.l.description.trim() && p.minor !== null && p.qty > 0) && parsed.every((p) => !p.l.description.trim() || (p.minor !== null && p.qty > 0));
  const total = parsed.reduce((s, p) => s + (p.minor !== null && p.qty > 0 ? (p.minor * BigInt(Math.round(p.qty * 100))) / 100n : 0n), 0n);
  const reset = () => { setCompanyId(''); setContactId(''); setDueDate(''); setPo(''); setTerms(null); setLines([blank()]); };
  const set = (key: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const create = useCommerceAction(
    async () => (await api.post<{ data: { id: string } }>('/invoices', {
      companyId, contactId: contactId || null, currency, dueDate: dueDate || undefined, poNumber: po.trim() || undefined, ...termsBody(chosen),
      lines: parsed.filter((p) => p.l.description.trim() && p.minor !== null).map((p) => ({ description: p.l.description.trim(), quantity: p.qty, unitPriceMinor: p.minor!.toString() })),
    })).data,
    { success: t('panel.created'), onDone: (r) => { reset(); onOpenChange(false); window.location.assign(`/${getTenant()}/invoices/${r.id}`); } },
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}
      title={t('panel.title')}
      subtitle={t('panel.subtitle')}
      closeLabel={t('panel.close')}
      className="!max-w-[520px]"
      footer={
        <>
          <button type="button" className={relBtn} onClick={() => onOpenChange(false)}>{t('panel.cancel')}</button>
          <button type="button" className={relPrimary} disabled={!valid || create.isPending} onClick={() => create.mutate(undefined)}>{t('panel.save')}</button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-6 py-5">
        <div className="flex flex-col gap-1">
          <span className={labelCls}>{t('panel.customer')}</span>
          <Select aria-label={t('panel.customer')} value={companyId} placeholder={t('panel.pickCustomer')} onValueChange={(v) => { setCompanyId(v); setContactId(''); }} options={(companies.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        </div>
        <div className="flex gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className={labelCls}>{t('panel.contact')}</span>
            <Select aria-label={t('panel.contact')} value={contactId} placeholder={t('panel.pickContact')} onValueChange={setContactId} options={contacts.map((p) => ({ value: p.id, label: [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' ') }))} />
          </div>
          <label className="flex w-[180px] flex-col gap-1"><span className={labelCls}>{t('panel.due')}</span><DatePicker value={shownDue || null} onValueChange={(d) => setDueDate(d ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={t('panel.due')} /></label>
        </div>
        <div className="flex gap-3">
          <TermsField value={chosen} onChange={(v) => { setTerms(v); setDueDate(''); }} label={t('panel.terms')} />
          <label className="flex w-[180px] flex-col gap-1"><span className={labelCls}>{t('panel.po')}</span><span className={fieldBox}><input value={po} maxLength={60} onChange={(e) => setPo(e.target.value)} className={`${inputCls} font-mono`} /></span></label>
        </div>
        <div className="flex flex-col gap-2">
          <span className={labelCls}>{t('panel.lines')}</span>
          {lines.map((l) => (
            <div key={l.key} className="flex items-center gap-2">
              <span className={`${fieldBox} min-w-0 flex-1`}><input aria-label={t('panel.description')} value={l.description} placeholder={t('panel.description')} onChange={(e) => set(l.key, { description: e.target.value })} className={inputCls} /></span>
              <span className={`${fieldBox} w-16`}><input aria-label={t('panel.qty')} inputMode="decimal" value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} className={`${inputCls} text-right tabular-nums`} /></span>
              <span className={`${fieldBox} w-32`}><input aria-label={t('panel.price', { currency })} inputMode="decimal" value={l.price} placeholder={currency} onChange={(e) => set(l.key, { price: e.target.value })} className={`${inputCls} text-right tabular-nums`} /></span>
            </div>
          ))}
          <button type="button" className="inline-flex h-8 w-fit items-center gap-1.5 text-md font-semibold text-jade-link" onClick={() => setLines((all) => [...all, blank()])}><PlusIcon size={14} strokeWidth={2} aria-hidden />{t('panel.addLine')}</button>
        </div>
        <div className="flex items-baseline justify-between border-t border-divider pt-3 text-[14px]">
          <span className="text-slate-strong">{t('panel.subtotal')}</span>
          <span className="font-semibold tabular-nums">{f.money({ amountMinor: total.toString(), currencyCode: currency })}</span>
        </div>
        <span className="text-[12px] text-slate">{t('panel.vatNote')}</span>
      </div>
    </Sheet>
  );
}
