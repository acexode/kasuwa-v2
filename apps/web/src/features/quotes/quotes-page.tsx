'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, EmptyState, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { STATUS_COLOR, useCommerceAction, useRecords, type Money, type Row } from '@/features/catalog/commerce';

type Quote = Row & { name: string; quoteNumber: string | null; status: string; version: number; total: Money | null; expiryDate: string | null; companyId: string | null };
type Opp = Row & { name: string };

export function QuotesPage() {
  const t = useTranslations('quotes');
  const f = useFormat();
  const tenant = getTenant();
  const quotes = useRecords<Quote>('quote', { sort: 'createdAt:desc' });
  const opps = useRecords<Opp>('opportunity', { sort: 'name:asc' });
  const [name, setName] = useState('');
  const [oppId, setOppId] = useState('');
  const create = useCommerceAction(
    () => (oppId ? api.post<{ data: Row }>(`/quotes/from-opportunity/${oppId}`, name ? { name } : {}) : api.post<{ data: Row }>('/records/quote', { name })),
    { onDone: (r) => window.location.assign(`/${tenant}/quotes/${r.data.id}`) },
  );
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label={t('new.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('new.opportunity')} hint={t('new.opportunityHint')}>
          {(id) => <Select id={id} value={oppId} placeholder={t('new.none')} onValueChange={setOppId} options={(opps.data ?? []).map((o) => ({ value: o.id, label: o.name }))} />}
        </Field>
        <Button variant="primary" disabled={(!name && !oppId) || create.isPending} onClick={() => create.mutate(undefined)}>{t('new.create')}</Button>
      </Card>
      {quotes.isLoading ? <Skeleton className="h-32" /> : !quotes.data?.length ? <EmptyState title={t('empty')} /> : (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left text-fg-muted"><th className="py-2">{t('col.number')}</th><th>{t('col.name')}</th><th>{t('col.status')}</th><th>{t('col.expiry')}</th><th className="text-right">{t('col.total')}</th></tr></thead>
          <tbody>
            {quotes.data.map((q) => (
              <tr key={q.id} className="border-b border-border">
                <td className="py-2"><Link className="text-primary underline" href={`/${tenant}/quotes/${q.id}`}>{q.quoteNumber ?? '-'}</Link> <span className="text-fg-muted">v{q.version}</span></td>
                <td>{q.name}</td>
                <td><Tag color={STATUS_COLOR[q.status]}>{t(`status.${q.status}`)}</Tag></td>
                <td>{q.expiryDate ? f.date(q.expiryDate) : ''}</td>
                <td className="text-right">{q.total ? f.money(q.total) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
