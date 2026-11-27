'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, EmptyState, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { STATUS_COLOR, useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';

type Payment = Row & { amount: Money | null; provider: string; reference: string; status: string; method: string | null; paidAt: string | null; invoiceId: string | null };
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

export function PaymentsPage() {
  const t = useTranslations('payments');
  const f = useFormat();
  const payments = useRecords<Payment>('payment', { sort: 'createdAt:desc' });
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {payments.isLoading ? <Skeleton className="h-32" /> : !payments.data?.length ? <EmptyState title={t('empty')} /> : (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left text-fg-muted"><th className="py-2">{t('col.reference')}</th><th>{t('col.provider')}</th><th>{t('col.status')}</th><th>{t('col.paidAt')}</th><th className="text-right">{t('col.amount')}</th></tr></thead>
          <tbody>
            {payments.data.map((p) => (
              <tr key={p.id} className="border-b border-border">
                <td className="py-2">{p.reference}</td><td>{p.provider}</td>
                <td><Tag color={STATUS_COLOR[p.status]}>{t(`status.${p.status}`)}</Tag></td>
                <td>{p.paidAt ? f.dateTime(p.paidAt) : ''}</td>
                <td className="text-right">{p.amount ? f.money(p.amount) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Providers />
    </div>
  );
}
