'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Field, Input, Sheet, Textarea } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { useDistributeLead, type DistributableLead, type PartnerChoice, type PartnerLeadOffer } from './use-lead-distribute';

const BLANK = { firstName: '', lastName: '', companyName: '', email: '', phone: '', region: '', industry: '', message: '' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Hands one lead to the partner rules by hand. The rules decide who gets it; this reports the result. */
export function DistributeLeadSheet({ open, onOpenChange, partners }: { open: boolean; onOpenChange: (o: boolean) => void; partners: PartnerChoice[] }) {
  const t = useTranslations('w24cSales.distribute');
  const f = useFormat();
  const [v, setV] = useState(BLANK);
  const [result, setResult] = useState<PartnerLeadOffer | null>(null);
  const send = useDistributeLead(partners);
  const set = (patch: Partial<typeof BLANK>) => { setV({ ...v, ...patch }); setResult(null); };
  const emailOk = !v.email.trim() || EMAIL_RE.test(v.email.trim());
  const valid = emailOk && !!(v.email.trim() || v.phone.trim() || v.companyName.trim());
  const body = (): DistributableLead => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x)) as DistributableLead;
  const partner = partners.find((p) => p.id === result?.partnerId);
  const close = (o: boolean) => { if (!o) { setV(BLANK); setResult(null); } onOpenChange(o); };
  return (
    <Sheet open={open} onOpenChange={close} title={t('title')} subtitle={t('subtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={() => close(false)}>{t('close')}</Button><Button variant="primary" disabled={!valid || send.isPending} onClick={() => send.mutate(body(), { onSuccess: setResult })}>{t('offer')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        {result && (result.status === 'OFFERED'
          ? <Banner tone="success" title={t('offered', { partner: partner?.name ?? t('aPartner') })}>{result.dueAt ? t('offeredBody', { when: f.dateTime(result.dueAt) }) : null}</Banner>
          : <Banner tone="warning" title={t('unassigned')}>{t('unassignedBody')}</Banner>)}
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Field label={t('firstName')}>{(id) => <Input id={id} value={v.firstName} maxLength={100} onChange={(e) => set({ firstName: e.target.value })} />}</Field>
          <Field label={t('lastName')}>{(id) => <Input id={id} value={v.lastName} maxLength={100} onChange={(e) => set({ lastName: e.target.value })} />}</Field>
        </div>
        <Field label={t('company')}>{(id) => <Input id={id} value={v.companyName} maxLength={200} onChange={(e) => set({ companyName: e.target.value })} />}</Field>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Field label={t('email')} error={emailOk ? undefined : t('invalidEmail')}>{(id) => <Input id={id} type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} />}</Field>
          <Field label={t('phone')}>{(id) => <Input id={id} value={v.phone} maxLength={40} onChange={(e) => set({ phone: e.target.value })} />}</Field>
          <Field label={t('region')} hint={t('regionHint')}>{(id) => <Input id={id} value={v.region} maxLength={80} onChange={(e) => set({ region: e.target.value })} />}</Field>
          <Field label={t('industry')}>{(id) => <Input id={id} value={v.industry} maxLength={80} onChange={(e) => set({ industry: e.target.value })} />}</Field>
        </div>
        <Field label={t('message')}>{(id) => <Textarea id={id} rows={3} value={v.message} maxLength={4000} onChange={(e) => set({ message: e.target.value })} />}</Field>
        <p className="m-0 text-[12px] leading-normal text-slate">{t('note')}</p>
      </div>
    </Sheet>
  );
}
