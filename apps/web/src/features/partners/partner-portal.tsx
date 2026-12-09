'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, FileIcon, Input, Skeleton, Textarea } from '@kasuwa/ui';
import { MdfClaimForm } from './mdf-claim-form';
import { Pill } from '../portal/portal-ui';
import { errMessage, usePortal } from '../portal/portal-context';

type Money = { amountMinor: string; currencyCode: string };
type Deal = { id: string; name: string; customerName: string; amount: Money | null; status: string; hasConflict: boolean; decisionReason: string | null; protectedUntil: string | null };
type Lead = { id: string; status: string; dueAt: string | null; lead: Record<string, string | null> };
type Mdf = { id: string; title: string; status: string; budget: Money | null; approvedAmount: Money | null; claimAmount: Money | null };
type Asset = { id: string; name: string; description: string | null; category: string | null };
type OppQuote = { id: string; number: string | null; status: string; total: Money | null };
type Opp = { id: string; name: string; stage: string; amount: Money | null; closeDate: string | null; quotes?: OppQuote[] };
type QuoteDetail = { id: string; number: string | null; name: string; status: string; version: number; expiryDate: string | null; terms: string | null; subtotal: Money | null; discountTotal: Money | null; taxTotal: Money | null; total: Money | null; lines: { description: string; quantity: string; unitPrice: Money | null; discountPct: string; lineTotal: Money | null }[] };

const money = (m: Money | null) => (m ? (Number(m.amountMinor) / 100).toLocaleString(m.currencyCode === 'NGN' ? 'en-NG' : undefined, { style: 'currency', currency: m.currencyCode, maximumFractionDigits: 0 }) : '');
const toMoney = (v: string, currencyCode = 'NGN'): Money | null => (v && Number(v) > 0 ? { amountMinor: String(Math.round(Number(v) * 100)), currencyCode } : null);
const dealTone = (s: string): 'brand' | 'amber' | 'gray' | 'red' => (s === 'APPROVED' || s === 'CONVERTED' ? 'brand' : s === 'REJECTED' || s === 'EXPIRED' ? 'red' : s === 'SUBMITTED' ? 'amber' : 'gray');
const leadTone = (s: string): 'brand' | 'amber' | 'gray' => (s === 'ACCEPTED' ? 'brand' : s === 'OFFERED' ? 'amber' : 'gray');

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
  const canSave = form.name.length >= 2 && form.customerName.length >= 2;
  const registerForm = (
    <div className="flex flex-col gap-3 rounded-xl p-5 ring-1 ring-ring">
      <h2 className="text-lg font-semibold">{t('registerTitle')}</h2>
      <p className="text-sm leading-normal text-slate-strong">{t('registerHint')}</p>
      {create.error && <Banner tone="danger">{errMessage(create.error, t('failed'))}</Banner>}
      <Field label={t('dealName')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
      <Field label={t('customer')}>{(id) => <Input id={id} value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />}</Field>
      <Field label={t('domain')} hint={t('domainHint')}>{(id) => <Input id={id} value={form.customerDomain} onChange={(e) => setForm({ ...form, customerDomain: e.target.value })} />}</Field>
      <Field label={t('value')}>{(id) => <Input id={id} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
      <button type="button" className="flex h-11 items-center justify-center rounded-xl bg-[var(--t-brand)] text-[15.5px] font-semibold text-[var(--t-brand-ink)] disabled:opacity-50" disabled={!canSave || create.isPending} onClick={() => create.mutate(true)}>{t('register')}</button>
      <Button variant="secondary" disabled={!canSave} loading={create.isPending} onClick={() => create.mutate(false)}>{t('saveDraft')}</Button>
    </div>
  );
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center"><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{t('title')}</h1><Button className="ms-auto lg:hidden" variant="primary" onClick={() => setOpen(!open)}>{t('new')}</Button></div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        {!rows.length ? <EmptyState title={t('empty')} /> : (
          <ul className="flex flex-col overflow-hidden rounded-xl ring-1 ring-ring">
            {rows.map((d) => (
              <li key={d.id} className="flex flex-col gap-1.5 border-b border-ring px-5 py-3.5 last:border-b-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <div className="flex min-w-0 flex-1 flex-col"><span className="text-[15px] font-semibold">{d.customerName}</span><span className="text-[13px] text-slate">{d.name}</span></div>
                  <span className="text-[15px] font-semibold tabular-nums">{money(d.amount)}</span>
                  <Pill tone={dealTone(d.status)}>{t(`status.${d.status}`)}</Pill>
                </div>
                {d.hasConflict && <Banner tone="warning">{t('conflict')}</Banner>}
                {d.decisionReason && <p className="text-sm text-slate-strong">{d.decisionReason}</p>}
                {d.protectedUntil && d.status === 'APPROVED' && <p className="text-sm text-slate-strong">{t('protectedUntil', { date: new Date(d.protectedUntil).toLocaleDateString() })}</p>}
                <div className="flex gap-2">
                  {(d.status === 'DRAFT' || d.status === 'REJECTED') && <Button size="sm" variant="primary" onClick={() => act.mutate({ id: d.id, action: 'submit' })}>{t('submit')}</Button>}
                  {['DRAFT', 'REJECTED', 'SUBMITTED'].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: d.id, action: 'withdraw' })}>{t('withdraw')}</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className={open ? 'block' : 'hidden lg:block'}>{registerForm}</div>
      </div>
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
      <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{t('title')}</h1>
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col overflow-hidden rounded-xl ring-1 ring-ring">
          {rows.map((l) => (
            <li key={l.id} className="border-b border-ring last:border-b-0">
              <div className="flex flex-col gap-2 px-4 py-3.5 md:px-5">
                <div className="flex flex-wrap items-center gap-2"><span className="text-base font-semibold">{l.lead.companyName ?? t('unnamed')}</span><span className="ms-auto"><Pill tone={leadTone(l.status)}>{t(`status.${l.status}`)}</Pill></span>{l.status === 'OFFERED' && l.dueAt && <span className="order-last w-full text-[13px] text-slate">{t('answerBy', { when: new Date(l.dueAt).toLocaleString() })}</span>}</div>
                {l.lead.summary && <p className="text-sm text-slate-strong">{l.lead.summary}</p>}
                {l.status === 'ACCEPTED' && <p className="text-sm">{[l.lead.firstName, l.lead.lastName, l.lead.email, l.lead.phone].filter(Boolean).join(' · ')}</p>}
                {l.status === 'OFFERED' && (
                  <div className="flex flex-wrap items-end gap-2">
                    <Button variant="primary" onClick={() => respond.mutate({ id: l.id, action: 'accept' })}>{t('accept')}</Button>
                    <Input aria-label={t('reason')} placeholder={t('reason')} value={reason[l.id] ?? ''} onChange={(e) => setReason({ ...reason, [l.id]: e.target.value })} />
                    <Button variant="secondary" disabled={(reason[l.id] ?? '').length < 2} onClick={() => respond.mutate({ id: l.id, action: 'reject' })}>{t('reject')}</Button>
                  </div>
                )}
              </div>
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
  const [claiming, setClaiming] = useState<string | null>(null);
  const tc = useTranslations('w24cSales.claim');
  const [form, setForm] = useState({ title: '', description: '', budget: '' });
  const create = useDo('/portal/partner/mdf', async (submit: boolean) => p.send('POST', '/portal/partner/mdf', { title: form.title, description: form.description || undefined, budget: toMoney(form.budget), submit }));
  const submit = useDo('/portal/partner/mdf', async (id: string) => p.send('POST', `/portal/partner/mdf/${id}/submit`));
  if (q.isLoading) return <Skeleton className="h-40" />;
  const rows = q.data?.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center"><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{t('title')}</h1><Button className="ms-auto" variant="primary" onClick={() => setOpen(!open)}>{t('new')}</Button></div>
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
        <ul className="flex flex-col overflow-hidden rounded-xl ring-1 ring-ring">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-ring px-4 py-3.5 last:border-b-0 md:px-5"><span className="min-w-0 flex-1 text-[15px] font-semibold">{r.title}</span><span className="text-[15px] font-semibold tabular-nums">{money(r.approvedAmount ?? r.budget)}</span><Pill tone="gray">{t(`status.${r.status}`)}</Pill>{r.status === 'DRAFT' && <Button size="sm" variant="primary" onClick={() => submit.mutate(r.id)}>{t('submit')}</Button>}{(r.status === 'APPROVED' || r.status === 'CLAIM_REJECTED') && r.approvedAmount && <Button size="sm" variant="primary" onClick={() => setClaiming(claiming === r.id ? null : r.id)}>{tc('open')}</Button>}{claiming === r.id && r.approvedAmount && <div className="w-full pt-2"><MdfClaimForm id={r.id} approved={r.approvedAmount} onDone={() => setClaiming(null)} /></div>}</li>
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
      <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{t('title')}</h1>
      {!rows.length ? <EmptyState title={t('empty')} /> : (
        <ul className="flex flex-col overflow-hidden rounded-xl ring-1 ring-ring">
          {rows.map((a) => (
            <li key={a.id} className="flex items-center gap-3 border-b border-ring px-4 py-3 last:border-b-0 md:px-5">
              <span aria-hidden className="flex size-10 flex-none items-center justify-center rounded-lg bg-surface-sunken text-slate-strong"><FileIcon size={18} /></span>
              <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[15px] font-semibold">{a.name}</span>{a.description && <span className="truncate text-[13px] text-slate">{a.description}</span>}</span>
              <Button size="sm" variant="secondary" onClick={() => open.mutate(a.id)}>{t('open')}</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One quote on a registered opportunity: status, validity, the lines and the totals. */
function QuoteRow({ q }: { q: OppQuote }) {
  const t = useTranslations('partners.portal.overview');
  const p = usePortal();
  const [open, setOpen] = useState(false);
  const d = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'quote', q.id], enabled: open, queryFn: async () => (await p.get<{ data: QuoteDetail }>(`/portal/partner/quotes/${q.id}`)).data });
  return (
    <div className="flex flex-col gap-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-3 border-0 bg-transparent p-0 text-start text-[14px]">
        <span className="font-medium">{q.number ?? t('quote')}</span><Pill tone="gray">{q.status}</Pill><span className="ms-auto tabular-nums">{money(q.total)}</span>
        <span className="text-[13px] font-semibold text-[var(--t-brand)]">{open ? t('hideQuote') : t('showQuote')}</span>
      </button>
      {open ? (
        d.isLoading ? <Skeleton className="h-16" /> : d.error ? <Banner tone="danger">{errMessage(d.error, t('quoteFailed'))}</Banner> : d.data ? (
          <div className="flex flex-col gap-2 rounded-xl p-4 ring-1 ring-ring">
            <p className="m-0 text-[13px] text-slate">{[t('version', { n: d.data.version }), d.data.expiryDate ? t('validUntil', { date: d.data.expiryDate }) : null].filter(Boolean).join(' · ')}</p>
            <table className="w-full text-[13px]">
              <thead><tr className="text-slate"><th className="text-start font-medium">{t('item')}</th><th className="text-end font-medium">{t('qty')}</th><th className="text-end font-medium">{t('unit')}</th><th className="text-end font-medium">{t('lineTotal')}</th></tr></thead>
              <tbody>{d.data.lines.map((l, i) => <tr key={i}><td>{l.description}</td><td className="text-end tabular-nums">{l.quantity}</td><td className="text-end tabular-nums">{money(l.unitPrice)}</td><td className="text-end tabular-nums">{money(l.lineTotal)}</td></tr>)}</tbody>
            </table>
            <dl className="m-0 ms-auto flex flex-col gap-0.5 text-[13px]">
              {d.data.subtotal ? <div className="flex justify-between gap-6"><dt className="text-slate">{t('subtotal')}</dt><dd className="m-0 tabular-nums">{money(d.data.subtotal)}</dd></div> : null}
              {d.data.taxTotal ? <div className="flex justify-between gap-6"><dt className="text-slate">{t('tax')}</dt><dd className="m-0 tabular-nums">{money(d.data.taxTotal)}</dd></div> : null}
              <div className="flex justify-between gap-6 font-semibold"><dt>{t('total')}</dt><dd className="m-0 tabular-nums">{money(d.data.total)}</dd></div>
            </dl>
            {d.data.terms ? <p className="m-0 whitespace-pre-wrap text-[12px] text-slate">{d.data.terms}</p> : null}
          </div>
        ) : null
      ) : null}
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
      <div className="flex items-center gap-2"><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{d.partner.name}</h1><Pill tone="brand">{t(`tier.${d.partner.tier}`)}</Pill></div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[[t('approvedDeals'), d.deals.APPROVED ?? 0], [t('pendingDeals'), d.deals.SUBMITTED ?? 0], [t('leadsWaiting'), d.leadsWaiting]].map(([label, n]) => (
          <div key={String(label)} className="flex flex-col gap-2 rounded-xl p-5 ring-1 ring-ring"><p className="text-[13.5px] text-slate-strong">{label}</p><p className="text-[32px] font-semibold leading-none tracking-[-0.02em]">{n}</p></div>
        ))}
      </div>
      <h2 className="text-lg font-semibold">{t('opportunities')}</h2>
      {opps.data?.data.length ? <ul className="flex flex-col overflow-hidden rounded-xl ring-1 ring-ring">{opps.data.data.map((o) => <li key={o.id} className="flex flex-col gap-2 border-b border-ring px-5 py-3.5 last:border-b-0"><div className="flex items-center gap-3"><span className="flex-1 text-[15px] font-semibold">{o.name}</span><Pill tone="gray">{o.stage}</Pill><span className="tabular-nums">{money(o.amount)}</span></div>{o.quotes?.map((q) => <QuoteRow key={q.id} q={q} />)}</li>)}</ul> : <p className="text-slate">{t('noOpportunities')}</p>}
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
