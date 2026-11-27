'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { errMessage, usePortal } from '../portal/portal-context';

type Money = { amountMinor: string; currencyCode: string };
type Deal = { id: string; name: string; customerName: string; amount: Money | null; status: string; hasConflict: boolean; decisionReason: string | null; protectedUntil: string | null };
type Lead = { id: string; status: string; dueAt: string | null; lead: Record<string, string | null> };
type Mdf = { id: string; title: string; status: string; budget: Money | null; approvedAmount: Money | null; claimAmount: Money | null };
type Asset = { id: string; name: string; description: string | null; category: string | null };
type Opp = { id: string; name: string; stage: string; amount: Money | null; closeDate: string | null };

const money = (m: Money | null) => (m ? (Number(m.amountMinor) / 100).toLocaleString(undefined, { style: 'currency', currency: m.currencyCode }) : '');
const toMoney = (v: string, currencyCode = 'NGN'): Money | null => (v && Number(v) > 0 ? { amountMinor: String(Math.round(Number(v) * 100)), currencyCode } : null);
const dealColor = (s: string) => (s === 'APPROVED' || s === 'CONVERTED' ? 'green' : s === 'REJECTED' || s === 'EXPIRED' ? 'red' : s === 'SUBMITTED' ? 'blue' : 'gray');

function useRows<T>(path: string) {
  const p = usePortal();
  return useQuery({ queryKey: ['portal', p.tenant, p.portal, path], queryFn: async () => (await p.get<{ data: T[]; meta?: { quotesAvailable?: boolean } }>(path)) });
}

function useDo<V>(path: string, fn: (v: V) => Promise<unknown>) {
  const p = usePortal();
  const qc = useQueryClient();
  const m = useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, path] }) });
  return m;
}

function Deals() {
  const t = useTranslations('partners.portal.deals');
  const p = usePortal();
  const q = useRows<Deal>('/portal/partner/deals');
  const [form, setForm] = useState({ name: '', customerName: '', customerDomain: '', amount: '' });
  const [open, setOpen] = useState(false);
  const create = useDo('/portal/partner/deals', async (submit: boolean) => p.send('POST', '/portal/partner/deals', { name: form.name, customerName: form.customerName, customerDomain: form.customerDomain || undefined, amount: toMoney(form.amount) ?? undefined, submit }));
  const act = useDo('/portal/partner/deals', async (v: { id: string; action: 'submit' | 'withdraw' }) => p.send('POST', `/portal/partner/deals/${v.id}/${v.action}`));
  if (q.isLoading) return <Skeleton className="h-40" />;
  const rows = q.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center"><h1 className="text-xl font-semibold">{t('title')}</h1><Button className="ml-auto" variant="primary" onClick={() => setOpen(!open)}>{t('new')}</Button></div>
      {open && (
        <Card className="flex flex-col gap-3">
          {create.error && <Banner tone="danger">{errMessage(create.error, t('failed'))}</Banner>}
          <Field label={t('dealName')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label={t('customer')}>{(id) => <Input id={id} value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />}</Field>
          <Field label={t('domain')} hint={t('domainHint')}>{(id) => <Input id={id} value={form.customerDomain} onChange={(e) => setForm({ ...form, customerDomain: e.target.value })} />}</Field>
          <Field label={t('value')}>{(id) => <Input id={id} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={form.name.length < 2 || form.customerName.length < 2} loading={create.isPending} onClick={() => create.mutate(false)}>{t('saveDraft')}</Button>
            <Button variant="primary" disabled={form.name.length < 2 || form.customerName.length < 2} loading={create.isPending} onClick={() => create.mutate(true)}>{t('register')}</Button>
          </div>
        </Card>
      )}
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col gap-2">
          {rows.map((d) => (
            <li key={d.id}>
              <Card className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{d.name}</span><span className="text-fg-muted">{d.customerName}</span><span className="ml-auto">{money(d.amount)}</span><Tag color={dealColor(d.status)}>{t(`status.${d.status}`)}</Tag></div>
                {d.hasConflict && <Banner tone="warning">{t('conflict')}</Banner>}
                {d.decisionReason && <p className="text-sm text-fg-muted">{d.decisionReason}</p>}
                {d.protectedUntil && d.status === 'APPROVED' && <p className="text-sm text-fg-muted">{t('protectedUntil', { date: new Date(d.protectedUntil).toLocaleDateString() })}</p>}
                <div className="flex gap-2">
                  {(d.status === 'DRAFT' || d.status === 'REJECTED') && <Button size="sm" variant="primary" onClick={() => act.mutate({ id: d.id, action: 'submit' })}>{t('submit')}</Button>}
                  {['DRAFT', 'REJECTED', 'SUBMITTED'].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: d.id, action: 'withdraw' })}>{t('withdraw')}</Button>}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Leads() {
  const t = useTranslations('partners.portal.leads');
  const p = usePortal();
  const q = useRows<Lead>('/portal/partner/leads');
  const [reason, setReason] = useState<Record<string, string>>({});
  const respond = useDo('/portal/partner/leads', async (v: { id: string; action: 'accept' | 'reject' }) => p.send('POST', `/portal/partner/leads/${v.id}/${v.action}`, v.action === 'reject' ? { reason: reason[v.id] } : undefined));
  if (q.isLoading) return <Skeleton className="h-40" />;
  const rows = q.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col gap-2">
          {rows.map((l) => (
            <li key={l.id}>
              <Card className="flex flex-col gap-2">
                <div className="flex items-center gap-2"><span className="font-medium">{l.lead.companyName ?? t('unnamed')}</span><Tag color={l.status === 'ACCEPTED' ? 'green' : l.status === 'OFFERED' ? 'blue' : 'gray'}>{t(`status.${l.status}`)}</Tag>{l.status === 'OFFERED' && l.dueAt && <span className="ml-auto text-sm text-fg-muted">{t('answerBy', { when: new Date(l.dueAt).toLocaleString() })}</span>}</div>
                {l.lead.summary && <p className="text-fg-muted">{l.lead.summary}</p>}
                {l.status === 'ACCEPTED' && <p className="text-sm">{[l.lead.firstName, l.lead.lastName, l.lead.email, l.lead.phone].filter(Boolean).join(' · ')}</p>}
                {l.status === 'OFFERED' && (
                  <div className="flex flex-wrap items-end gap-2">
                    <Button variant="primary" onClick={() => respond.mutate({ id: l.id, action: 'accept' })}>{t('accept')}</Button>
                    <Input aria-label={t('reason')} placeholder={t('reason')} value={reason[l.id] ?? ''} onChange={(e) => setReason({ ...reason, [l.id]: e.target.value })} />
                    <Button variant="secondary" disabled={(reason[l.id] ?? '').length < 2} onClick={() => respond.mutate({ id: l.id, action: 'reject' })}>{t('reject')}</Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {respond.error && <Banner tone="danger">{errMessage(respond.error, t('failed'))}</Banner>}
    </div>
  );
}

function MdfPage() {
  const t = useTranslations('partners.portal.mdf');
  const p = usePortal();
  const q = useRows<Mdf>('/portal/partner/mdf');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', budget: '' });
  const create = useDo('/portal/partner/mdf', async (submit: boolean) => p.send('POST', '/portal/partner/mdf', { title: form.title, description: form.description || undefined, budget: toMoney(form.budget), submit }));
  const submit = useDo('/portal/partner/mdf', async (id: string) => p.send('POST', `/portal/partner/mdf/${id}/submit`));
  if (q.isLoading) return <Skeleton className="h-40" />;
  const rows = q.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center"><h1 className="text-xl font-semibold">{t('title')}</h1><Button className="ml-auto" variant="primary" onClick={() => setOpen(!open)}>{t('new')}</Button></div>
      {open && (
        <Card className="flex flex-col gap-3">
          {create.error && <Banner tone="danger">{errMessage(create.error, t('failed'))}</Banner>}
          <Field label={t('activity')}>{(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}</Field>
          <Field label={t('description')}>{(id) => <Textarea id={id} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
          <Field label={t('budget')}>{(id) => <Input id={id} inputMode="decimal" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} />}</Field>
          <div className="flex gap-2"><Button variant="secondary" disabled={form.title.length < 2 || !toMoney(form.budget)} onClick={() => create.mutate(false)}>{t('saveDraft')}</Button><Button variant="primary" disabled={form.title.length < 2 || !toMoney(form.budget)} loading={create.isPending} onClick={() => create.mutate(true)}>{t('submit')}</Button></div>
        </Card>
      )}
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.id}><Card className="flex flex-wrap items-center gap-2"><span className="font-medium">{r.title}</span><span className="text-fg-muted">{money(r.approvedAmount ?? r.budget)}</span><Tag>{t(`status.${r.status}`)}</Tag>{r.status === 'DRAFT' && <Button size="sm" variant="primary" onClick={() => submit.mutate(r.id)}>{t('submit')}</Button>}</Card></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Assets() {
  const t = useTranslations('partners.portal.assets');
  const p = usePortal();
  const q = useRows<Asset>('/portal/partner/assets');
  const open = useMutation({ mutationFn: async (id: string) => (await p.get<{ data: { url: string } }>(`/portal/partner/assets/${id}/download`)).data.url, onSuccess: (url) => window.open(url, '_blank', 'noopener') });
  if (q.isLoading) return <Skeleton className="h-40" />;
  const rows = q.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {rows.map((a) => <li key={a.id}><Card className="flex flex-col gap-1"><span className="font-medium">{a.name}</span>{a.description && <span className="text-sm text-fg-muted">{a.description}</span>}<Button size="sm" variant="secondary" className="self-start" onClick={() => open.mutate(a.id)}>{t('open')}</Button></Card></li>)}
        </ul>
      )}
    </div>
  );
}

function Overview() {
  const t = useTranslations('partners.portal.overview');
  const p = usePortal();
  const q = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'overview'], queryFn: async () => (await p.get<{ data: { partner: { name: string; tier: string }; deals: Record<string, number>; leadsWaiting: number } }>('/portal/partner/overview')).data });
  const opps = useRows<Opp>('/portal/partner/opportunities');
  if (q.isLoading) return <Skeleton className="h-40" />;
  const d = q.data;
  if (!d) return <EmptyState title={t('empty')} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2"><h1 className="text-xl font-semibold">{d.partner.name}</h1><Tag color="purple">{t(`tier.${d.partner.tier}`)}</Tag></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><p className="text-sm text-fg-muted">{t('approvedDeals')}</p><p className="text-2xl font-semibold">{d.deals.APPROVED ?? 0}</p></Card>
        <Card><p className="text-sm text-fg-muted">{t('pendingDeals')}</p><p className="text-2xl font-semibold">{d.deals.SUBMITTED ?? 0}</p></Card>
        <Card><p className="text-sm text-fg-muted">{t('leadsWaiting')}</p><p className="text-2xl font-semibold">{d.leadsWaiting}</p></Card>
      </div>
      <h2 className="font-semibold">{t('opportunities')}</h2>
      {opps.data?.data.length ? <ul className="flex flex-col gap-2">{opps.data.data.map((o) => <li key={o.id}><Card className="flex gap-3"><span className="flex-1 font-medium">{o.name}</span><Tag>{o.stage}</Tag><span>{money(o.amount)}</span></Card></li>)}</ul> : <p className="text-fg-muted">{t('noOpportunities')}</p>}
      {opps.data?.meta?.quotesAvailable === false && <Banner tone="info">{t('quotesUnavailable')}</Banner>}
    </div>
  );
}

export function PartnerPortal({ path }: { path: string[] }) {
  switch (path[0]) {
    case 'deals': return <Deals />;
    case 'leads': return <Leads />;
    case 'mdf': return <MdfPage />;
    case 'assets': return <Assets />;
    default: return <Overview />;
  }
}
