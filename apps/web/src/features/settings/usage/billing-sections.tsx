'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Dialog, Field, Input } from '@kasuwa/ui';
import { api, ApiError } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { Pill, relBtn, relPrimary } from '@/features/relay/relay-ui';

export type Plan = { id: string; name: string; description: string; priceMinor: string; currency: string; seats: number; monthlyCredits: number };
export type Subscription = { plan: Plan; status: string; periodStart: string | null; periodEnd: string | null };
export type Invoice = { id: string; number: string; kind: 'subscription' | 'topup'; description: string; amountMinor: string; currency: string; status: 'open' | 'paid' | 'void'; checkoutUrl: string | null; issuedAt: string; paidAt: string | null };

/** The placeholder host the log payment driver issues in development; real gateways give a live checkout page. */
export const isTestCheckout = (url: string | null): boolean => !!url && /^https:\/\/pay\.invalid\//.test(url);

const card = 'flex min-w-0 flex-col gap-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]';
const here = () => (typeof window === 'undefined' ? undefined : window.location.href);
const goToCheckout = (url: string | null) => { if (url && !isTestCheckout(url)) window.location.assign(url); };

export function useBilling() {
  const sub = useQuery({ queryKey: ['billing', 'subscription'], queryFn: async () => (await api.get<ItemResponse<Subscription>>('/billing/subscription')).data });
  const plans = useQuery({ queryKey: ['billing', 'plans'], queryFn: async () => (await api.get<ItemResponse<Plan[]>>('/billing/plans')).data });
  const invoices = useQuery({
    queryKey: ['billing', 'invoices'], retry: false,
    queryFn: async () => (await api.get<ItemResponse<Invoice[]>>('/billing/invoices')).data,
    // A payment confirms through the gateway's webhook a moment after the customer returns.
    refetchInterval: (q) => ((q.state.data ?? []).some((i) => i.status === 'open') ? 8000 : false),
  });
  return { sub, plans, invoices };
}

function usePay() {
  const qc = useQueryClient();
  const done = () => Promise.all([qc.invalidateQueries({ queryKey: ['billing'] }), qc.invalidateQueries({ queryKey: ['usage'] })]);
  const simulate = useMutation({ mutationFn: (id: string) => api.post(`/billing/invoices/${id}/simulate-payment`), onSuccess: done, onError: (e) => notify.error(e) });
  return { done, simulate };
}

export function PlanSection({ sub, plans }: { sub?: Subscription; plans?: Plan[] }) {
  const t = useTranslations('billing');
  const f = useFormat();
  const { done, simulate } = usePay();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Invoice | null>(null);
  const change = useMutation({
    mutationFn: async (planId: string) => (await api.post<ItemResponse<{ switched: boolean; invoice: Invoice | null }>>('/billing/subscription', { planId, returnUrl: here() })).data,
    onSuccess: async (r) => {
      await done();
      if (r.switched) { setOpen(false); notify.success(t('switched')); return; }
      setPending(r.invoice);
      goToCheckout(r.invoice?.checkoutUrl ?? null);
    },
    onError: (e) => notify.error(e),
  });
  const price = (p: Plan) => (BigInt(p.priceMinor) === 0n ? t('free') : t('perMonth', { price: f.money({ amountMinor: p.priceMinor, currencyCode: p.currency }) }));
  const lapsed = sub?.status === 'lapsed';
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('plan')}</span>
          <div className="flex items-center gap-3">
            <h2 className="m-0 text-[24px] font-semibold tracking-[-0.02em]">{sub?.plan.name ?? '…'}</h2>
            {sub && <Pill tone={lapsed ? 'champagne' : 'jade'}>{lapsed ? t('lapsed') : t('active')}</Pill>}
          </div>
          {sub && (
            <p className="m-0 text-[14px] text-slate-strong">
              {t('summary', { seats: sub.plan.seats, credits: sub.plan.monthlyCredits.toLocaleString('en') })}
              {sub.periodEnd ? ` ${lapsed ? t('endedOn', { date: f.date(sub.periodEnd, 'medium') }) : t('renewsOn', { date: f.date(sub.periodEnd, 'medium') })}` : ''}
            </p>
          )}
        </div>
        <button type="button" className={relBtn} onClick={() => setOpen(true)}>{t('changePlan')}</button>
      </div>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setPending(null); }} title={t('choosePlan')} description={t('choosePlanHelp')}>
        {pending && (
          <Banner tone="info" title={t('invoiceReady', { number: pending.number })}>
            {isTestCheckout(pending.checkoutUrl)
              ? <button type="button" className={relPrimary} disabled={simulate.isPending} onClick={() => simulate.mutate(pending.id, { onSuccess: () => { setPending(null); setOpen(false); } })}>{t('testPay')}</button>
              : t('redirecting')}
          </Banner>
        )}
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {(plans ?? []).map((p) => {
            const current = p.id === sub?.plan.id && !lapsed;
            const free = BigInt(p.priceMinor) === 0n;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-nav p-4 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[15px] font-semibold">{p.name} <span className="font-normal text-slate">· {price(p)}</span></span>
                  <span className="text-[13px] text-slate">{p.description} {t('summary', { seats: p.seats, credits: p.monthlyCredits.toLocaleString('en') })}</span>
                </span>
                {current && free ? <Pill tone="jade">{t('current')}</Pill> : (
                  <button type="button" className={current ? relBtn : relPrimary} disabled={change.isPending} onClick={() => change.mutate(p.id)}>
                    {current ? t('renew') : free ? t('switchFree') : t('payAndSwitch')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Dialog>
    </section>
  );
}

export function InvoicesSection({ invoices }: { invoices: { data?: Invoice[]; error: unknown } }) {
  const t = useTranslations('billing');
  const f = useFormat();
  const { simulate } = usePay();
  const forbidden = invoices.error instanceof ApiError && invoices.error.isForbidden;
  const list = invoices.data ?? [];
  return (
    <section className={card}>
      <h2 className="m-0 text-[18px] font-semibold">{t('invoices')}</h2>
      {forbidden ? <p className="m-0 text-[14px] text-slate">{t('invoicesForbidden')}</p> : list.length === 0 ? <p className="m-0 text-[14px] text-slate">{t('invoicesNone')}</p> : null}
      <ul className="m-0 flex list-none flex-col p-0">
        {list.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 border-t border-divider py-3 text-[14px]">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">{i.number} · {i.description}</span>
              <span className="text-[13px] text-slate">{f.date(i.paidAt ?? i.issuedAt, 'medium')}</span>
            </span>
            <b className="font-semibold tabular-nums">{f.money({ amountMinor: i.amountMinor, currencyCode: i.currency })}</b>
            <Pill tone={i.status === 'paid' ? 'jade' : i.status === 'open' ? 'champagne' : 'neutral'}>{t(`status.${i.status}`)}</Pill>
            {i.status === 'open' && i.checkoutUrl && (isTestCheckout(i.checkoutUrl)
              ? <button type="button" className={relBtn} disabled={simulate.isPending} onClick={() => simulate.mutate(i.id)}>{t('testPay')}</button>
              : <a className={`${relBtn} no-underline`} href={i.checkoutUrl}>{t('payNow')}</a>)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Credit top-up paid by card: shows the price before redirecting to the gateway. */
export function TopUpDialog({ open, onOpenChange, creditPriceMinor, currency }: { open: boolean; onOpenChange: (o: boolean) => void; creditPriceMinor: number; currency: string }) {
  const t = useTranslations('billing');
  const f = useFormat();
  const { done, simulate } = usePay();
  const [credits, setCredits] = useState('1000');
  const [pending, setPending] = useState<Invoice | null>(null);
  const n = Number(credits);
  const valid = Number.isInteger(n) && n >= 100;
  const total = valid ? f.money({ amountMinor: String(Math.round(n * creditPriceMinor)), currencyCode: currency }) : '';
  const pay = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<Invoice>>('/billing/topups', { credits: n, returnUrl: here() })).data,
    onSuccess: async (inv) => { await done(); setPending(inv); goToCheckout(inv.checkoutUrl); },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setPending(null); }} title={t('topUpTitle')} description={t('topUpHelp')}
      footer={pending ? undefined : <button type="button" className={relPrimary} disabled={pay.isPending || !valid} onClick={() => pay.mutate()}>{valid ? t('payAmount', { amount: total }) : t('payCard')}</button>}>
      {pending ? (
        <Banner tone="info" title={t('invoiceReady', { number: pending.number })}>
          {isTestCheckout(pending.checkoutUrl)
            ? <button type="button" className={relPrimary} disabled={simulate.isPending} onClick={() => simulate.mutate(pending.id, { onSuccess: () => { setPending(null); onOpenChange(false); } })}>{t('testPay')}</button>
            : t('redirecting')}
        </Banner>
      ) : (
        <Field label={t('credits')} hint={valid ? t('totalHint', { amount: total }) : t('minHint')}>{(id) => <Input id={id} inputMode="numeric" value={credits} onChange={(e) => setCredits(e.target.value.replace(/\D/g, ''))} />}</Field>
      )}
    </Dialog>
  );
}
