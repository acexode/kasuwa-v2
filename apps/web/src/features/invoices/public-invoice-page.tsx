'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { CardIcon, PreviewIcon, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { PublicFrame, PublicHeader, publicPrimary, publicSecondary } from '@/features/public/public-frame';

type Money = { amountMinor?: string; currencyCode?: string } | null;
type View = {
  seller: string; sellerLogoUrl?: string | null; billTo: string | null; number: string | null; kind: string; status: string; currency: string; issueDate: string | null; dueDate: string | null; poNumber: string | null;
  paymentTerms: string | null; paymentTermsDays: number | null; notes: string | null; irn: string | null;
  subtotal: Money; discountTotal: Money; taxTotal: Money; whtTotal: Money; total: Money; amountPaid: Money; balanceDue: Money;
  lines: { description: string | null; quantity: string; unitPrice: Money; lineTotal: Money }[]; canPay: boolean;
};

const minor = (m: Money | undefined): bigint => (m?.amountMinor && /^-?\d+$/.test(m.amountMinor) ? BigInt(m.amountMinor) : 0n);

/** The customer's invoice page behind `/i/<token>`: the invoice, how it is paid, and a Pay button that opens the payment link. Opening it records a view. */
export function PublicInvoicePage({ token }: { token: string }) {
  const t = useTranslations('publicInvoice');
  const locale = useLocale();
  const qs = useSearchParams();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payFailed, setPayFailed] = useState(false);
  const path = `/public/invoices/${encodeURIComponent(token)}`;
  const r = qs?.get('r');
  const v = qs?.get('v');

  useEffect(() => {
    const q = new URLSearchParams();
    if (r) q.set('r', r);
    if (v) q.set('v', v);
    const suffix = q.toString();
    api.get<{ data: View }>(`${path}${suffix ? `?${suffix}` : ''}`).then((x) => setView(x.data)).catch(() => setError(true));
  }, [path, r, v]);

  const frame = (body: ReactNode, name = '', logoUrl?: string | null) => (
    <PublicFrame poweredBy={t('poweredBy')} wide>
      <PublicHeader name={name || t('brand')} logoUrl={logoUrl} />
      {body}
    </PublicFrame>
  );
  if (error) return frame(<p className="p-8 text-center text-[15px] text-slate-strong">{t('invalid')}</p>);
  if (!view) return frame(<div className="p-6"><Skeleton className="h-64" /></div>);

  const money = (m: Money | undefined) => {
    try { return userNumberFormat(locale, { style: 'currency', currency: view.currency, currencyDisplay: 'narrowSymbol' }).format(Number(minor(m)) / 100); } catch { return `${view.currency} ${Number(minor(m)) / 100}`; }
  };
  const day = (iso: string | null) => (iso ? userDateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : '—');
  const terms = !view.paymentTerms ? null : view.paymentTerms === 'DUE_ON_RECEIPT' || view.paymentTermsDays === 0 ? t('terms.DUE_ON_RECEIPT') : view.paymentTerms === 'CUSTOM' ? t('terms.customDays', { days: view.paymentTermsDays ?? 0 }) : t(`terms.${view.paymentTerms}`);
  const paid = view.status === 'PAID';
  const voided = view.status === 'VOID';
  const today = new Date().toISOString().slice(0, 10);
  const late = view.canPay && !!view.dueDate && view.dueDate.slice(0, 10) < today;
  const credit = view.kind === 'CREDIT_NOTE';

  const pay = async () => {
    setPaying(true);
    setPayFailed(false);
    try {
      const x = await api.post<{ data: { url: string } }>(`${path}/pay`);
      window.location.assign(x.data.url);
    } catch {
      setPayFailed(true);
      setPaying(false);
    }
  };

  const facts: [string, string, boolean][] = [
    [t('issued'), day(view.issueDate), false], [t('due'), day(view.dueDate), false],
    ...(terms ? [[t('terms.label'), terms, false] as [string, string, boolean]] : []),
    ...(view.poNumber ? [[t('po'), view.poNumber, true] as [string, string, boolean]] : []),
  ];

  return frame(
    <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{credit ? t('creditNote') : t('invoice')}</span>
          <h1 className="m-0 font-mono text-2xl font-semibold tracking-[-0.02em]">{view.number}</h1>
          {view.billTo && <span className="text-[15px] text-slate-strong">{t('billedTo', { name: view.billTo })}</span>}
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{paid ? t('status.PAID') : voided ? t('status.VOID') : t('balanceDue')}</span>
          <span className="text-[28px] font-semibold tabular-nums tracking-[-0.02em]" data-testid="balance">{money(view.balanceDue)}</span>
          {late && <span className="text-[13px] font-medium text-status-critical-text">{t('overdue')}</span>}
        </div>
      </div>

      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3 border-y border-divider py-4 md:grid-cols-4">
        {facts.map(([k, val, mono]) => (
          <div key={k} className="flex min-w-0 flex-col gap-0.5"><dt className="text-[12px] text-slate">{k}</dt><dd className={`m-0 text-md font-medium ${mono ? 'font-mono' : ''}`}>{val}</dd></div>
        ))}
      </dl>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-ring text-left text-[12px] font-medium tracking-[0.06em] text-slate uppercase">
              <th className="pb-2 font-medium">{t('col.item')}</th><th className="pb-2 text-right font-medium">{t('col.qty')}</th><th className="pb-2 text-right font-medium">{t('col.unit')}</th><th className="pb-2 text-right font-medium">{t('col.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {view.lines.map((l, i) => (
              <tr key={i} className="border-b border-divider align-top">
                <td className="py-3 pr-3 font-medium">{l.description}</td>
                <td className="py-3 text-right tabular-nums">{Number(l.quantity)}</td>
                <td className="py-3 text-right tabular-nums">{money(l.unitPrice)}</td>
                <td className="py-3 text-right font-semibold tabular-nums">{money(l.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end">
        <div className="w-full md:w-[340px]">
          {([[t('totals.subtotal'), money(view.subtotal)], [t('totals.tax'), money(view.taxTotal)], ...(minor(view.whtTotal) > 0n ? [[t('totals.wht'), money(view.whtTotal)]] : []), [t('totals.total'), money(view.total)], [t('totals.paid'), money(view.amountPaid)]] as string[][]).map(([k, val]) => (
            <div key={k} className="flex justify-between gap-6 py-1 text-[14px]"><span className="text-slate-strong">{k}</span><span className="tabular-nums">{val}</span></div>
          ))}
          <div className="mt-2 flex justify-between gap-6 border-t border-ink pt-3 text-[16px] font-semibold"><span>{t('totals.balance')}</span><span className="tabular-nums">{money(view.balanceDue)}</span></div>
        </div>
      </div>

      {view.notes && (
        <div className="rounded-[10px] bg-surface-sunken p-4">
          <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('note')}</span>
          <p className="m-0 mt-1 whitespace-pre-line text-[14px] leading-normal text-slate-strong">{view.notes}</p>
        </div>
      )}

      <div className="flex flex-col gap-3 md:flex-row">
        {view.canPay && <button type="button" className={`${publicPrimary} md:max-w-[280px]`} disabled={paying} onClick={() => void pay()}><CardIcon size={18} strokeWidth={2} aria-hidden />{t('pay', { amount: money(view.balanceDue) })}</button>}
        <button type="button" className={`${publicSecondary} md:max-w-[220px]`} onClick={() => window.open(`/api/v1${path}/pdf`, '_blank', 'noopener')}><PreviewIcon size={18} strokeWidth={2} aria-hidden />{t('pdf')}</button>
      </div>
      {payFailed && <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('payFailed')}</p>}
      {paid && <p className="m-0 text-[14px] text-jade-text">{t('paidThanks')}</p>}
    </div>,
    view.seller,
    view.sellerLogoUrl,
  );
}
