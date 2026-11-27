'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Select, Skeleton, Tabs, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAdminAction, useAdminList } from '../portal/admin-hooks';

type Money = { amountMinor: string; currencyCode: string };
type Conflict = { type: 'opportunity' | 'registration'; name?: string; stage?: string; partnerName?: string; status?: string };
type Deal = { id: string; name: string; customerName: string; partnerId: string; amount: Money | null; status: string; conflicts: Conflict[]; approvalRequestId: string | null };
type Mdf = { id: string; title: string; partnerId: string; status: string; budget: Money | null; approvedAmount: Money | null; claimAmount: Money | null };
type Rule = { id: string; name: string; method: string; minTier: string | null; acceptHours: number; isActive: boolean; partnerIds: string[] };
type Offer = { id: string; partnerId: string | null; status: string; attempt: number; dueAt: string | null; lead: { companyName?: string } };
type Partner = { id: string; name: string };

const money = (m: Money | null) => (m ? (Number(m.amountMinor) / 100).toLocaleString(undefined, { style: 'currency', currency: m.currencyCode }) : '');

function Deals({ partners }: { partners: Map<string, string> }) {
  const t = useTranslations('partners.admin.deals');
  const q = useAdminList<Deal[]>('partners', '/partners/deals');
  const [reason, setReason] = useState<Record<string, string>>({});
  const decide = useAdminAction('partners', (v: { id: string; decision: 'approve' | 'reject'; override?: boolean }) => api.post(`/partners/deals/${v.id}/decision`, { decision: v.decision, reason: reason[v.id] || undefined, overrideConflicts: v.override }));
  const convert = useAdminAction('partners', (id: string) => api.post(`/partners/deals/${id}/convert`), { success: t('converted') });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (!q.data?.length) return <EmptyState title={t('empty')} />;
  return (
    <ul className="flex flex-col gap-2">
      {q.data.map((d) => (
        <li key={d.id}>
          <Card className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{d.name}</span><span className="text-fg-muted">{d.customerName}</span><Tag>{partners.get(d.partnerId) ?? ''}</Tag><span className="ml-auto">{money(d.amount)}</span><Tag color={d.status === 'APPROVED' ? 'green' : d.status === 'SUBMITTED' ? 'blue' : 'gray'}>{t(`status.${d.status}`)}</Tag></div>
            {d.conflicts.length > 0 && (
              <Banner tone="warning" title={t('conflicts')}>
                <ul>{d.conflicts.map((c, i) => <li key={i}>{c.type === 'opportunity' ? t('conflictOpp', { name: c.name ?? '', stage: c.stage ?? '' }) : t('conflictReg', { partner: c.partnerName ?? '', status: c.status ?? '' })}</li>)}</ul>
              </Banner>
            )}
            {d.status === 'SUBMITTED' && (
              d.approvalRequestId ? <p className="text-sm text-fg-muted">{t('inApproval')}</p> : (
                <div className="flex flex-wrap items-end gap-2">
                  <Input aria-label={t('reason')} placeholder={t('reason')} value={reason[d.id] ?? ''} onChange={(e) => setReason({ ...reason, [d.id]: e.target.value })} />
                  <Button variant="primary" onClick={() => decide.mutate({ id: d.id, decision: 'approve', override: d.conflicts.length > 0 })}>{d.conflicts.length ? t('approveOverride') : t('approve')}</Button>
                  <Button variant="danger" disabled={!reason[d.id]} onClick={() => decide.mutate({ id: d.id, decision: 'reject' })}>{t('reject')}</Button>
                </div>
              )
            )}
            {d.status === 'APPROVED' && <Button size="sm" variant="secondary" className="self-start" onClick={() => convert.mutate(d.id)}>{t('convert')}</Button>}
          </Card>
        </li>
      ))}
    </ul>
  );
}

function MdfAdmin({ partners }: { partners: Map<string, string> }) {
  const t = useTranslations('partners.admin.mdf');
  const q = useAdminList<Mdf[]>('partners', '/partners/mdf');
  const [reason, setReason] = useState<Record<string, string>>({});
  const decide = useAdminAction('partners', (v: { id: string; decision: 'approve' | 'reject' }) => api.post(`/partners/mdf/${v.id}/decision`, { decision: v.decision, reason: reason[v.id] || undefined }));
  const paid = useAdminAction('partners', (id: string) => api.post(`/partners/mdf/${id}/paid`));
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (!q.data?.length) return <EmptyState title={t('empty')} />;
  return (
    <ul className="flex flex-col gap-2">
      {q.data.map((m) => (
        <li key={m.id}>
          <Card className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{m.title}</span><Tag>{partners.get(m.partnerId) ?? ''}</Tag><span className="text-fg-muted">{money(m.claimAmount ?? m.approvedAmount ?? m.budget)}</span><Tag>{t(`status.${m.status}`)}</Tag>
            {(m.status === 'SUBMITTED' || m.status === 'CLAIM_SUBMITTED') && (
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <Input aria-label={t('reason')} placeholder={t('reason')} value={reason[m.id] ?? ''} onChange={(e) => setReason({ ...reason, [m.id]: e.target.value })} />
                <Button size="sm" variant="primary" onClick={() => decide.mutate({ id: m.id, decision: 'approve' })}>{t('approve')}</Button>
                <Button size="sm" variant="danger" disabled={!reason[m.id]} onClick={() => decide.mutate({ id: m.id, decision: 'reject' })}>{t('reject')}</Button>
              </span>
            )}
            {m.status === 'CLAIM_APPROVED' && <Button className="ml-auto" size="sm" variant="primary" onClick={() => paid.mutate(m.id)}>{t('markPaid')}</Button>}
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Distribution() {
  const t = useTranslations('partners.admin.leads');
  const rules = useAdminList<Rule[]>('partners', '/partners/lead-rules');
  const offers = useAdminList<Offer[]>('partners', '/partners/leads');
  const [form, setForm] = useState({ name: '', method: 'round_robin', acceptHours: '24', minTier: '' });
  const create = useAdminAction('partners', () => api.post('/partners/lead-rules', { name: form.name, method: form.method, acceptHours: Number(form.acceptHours), minTier: form.minTier || null, partnerIds: [] }), { success: t('ruleSaved'), onDone: () => setForm({ ...form, name: '' }) });
  const remove = useAdminAction('partners', (id: string) => api.delete(`/partners/lead-rules/${id}`));
  return (
    <div className="flex flex-col gap-4">
      <Card className="grid gap-3 sm:grid-cols-5">
        <Field label={t('ruleName')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label={t('method')}>{() => <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })} options={['round_robin', 'tier_weighted', 'first_available'].map((m) => ({ value: m, label: t(`methods.${m}`) }))} />}</Field>
        <Field label={t('minTier')}>{() => <Select value={form.minTier} onValueChange={(v) => setForm({ ...form, minTier: v })} options={[{ value: '', label: t('anyTier') }, ...['SILVER', 'GOLD', 'PLATINUM'].map((x) => ({ value: x, label: x }))]} />}</Field>
        <Field label={t('acceptHours')}>{(id) => <Input id={id} inputMode="numeric" value={form.acceptHours} onChange={(e) => setForm({ ...form, acceptHours: e.target.value })} />}</Field>
        <div className="flex items-end"><Button variant="primary" disabled={!form.name} loading={create.isPending} onClick={() => create.mutate(undefined)}>{t('addRule')}</Button></div>
      </Card>
      <ul className="flex flex-col gap-2">{rules.data?.map((r) => <li key={r.id}><Card className="flex items-center gap-2"><span className="font-medium">{r.name}</span><Tag>{t(`methods.${r.method}`)}</Tag><span className="text-sm text-fg-muted">{t('hours', { count: r.acceptHours })}</span><Button className="ml-auto" size="sm" variant="ghost" onClick={() => remove.mutate(r.id)}>{t('delete')}</Button></Card></li>)}</ul>
      <h2 className="font-semibold">{t('offers')}</h2>
      {!offers.data?.length ? <p className="text-fg-muted">{t('noOffers')}</p> : (
        <ul className="flex flex-col gap-2">{offers.data.map((o) => <li key={o.id}><Card className="flex items-center gap-2"><span>{o.lead.companyName ?? t('unnamed')}</span><Tag color={o.status === 'ACCEPTED' ? 'green' : o.status === 'UNASSIGNED' ? 'red' : 'blue'}>{t(`status.${o.status}`)}</Tag><span className="text-sm text-fg-muted">{t('attempt', { n: o.attempt })}</span></Card></li>)}</ul>
      )}
    </div>
  );
}

export function PartnersAdminPage() {
  const t = useTranslations('partners.admin');
  const partners = useAdminList<Partner[]>('lookups', '/records/partner?limit=200');
  const names = new Map((partners.data ?? []).map((p) => [p.id, p.name]));
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-fg-muted">{t('recordsHint')}</p>
      <Tabs items={[
        { value: 'deals', label: t('tabs.deals'), content: <Deals partners={names} /> },
        { value: 'mdf', label: t('tabs.mdf'), content: <MdfAdmin partners={names} /> },
        { value: 'leads', label: t('tabs.leads'), content: <Distribution /> },
      ]} />
    </div>
  );
}
