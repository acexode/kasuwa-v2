'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Checkbox, SearchIcon, Sheet, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { useCommerceAction } from '@/features/catalog/commerce';
import { monoCls, relBtn, relPrimary } from '@/features/relay/relay-ui';
import type { Suggestion, Suggestions } from './types';
import { methodLabel, providerLabel, useHm, useMoney } from './util';

/** Side panel to settle one payment against an open invoice: ranked candidates, a search, part payments, receipt and "remember this payer". */
export function MatchPanel({ paymentId, queue, onClose, onSwitch }: { paymentId: string; queue: string[]; onClose: () => void; onSwitch: (id: string) => void }) {
  const t = useTranslations('payments');
  const f = useFormat();
  const hm = useHm();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [receipt, setReceipt] = useState(true);
  const [remember, setRemember] = useState(true);
  useEffect(() => { const id = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(id); }, [q]);
  useEffect(() => { setPicked(null); setQ(''); }, [paymentId]);

  const data = useQuery({
    queryKey: qk(getTenant(), 'commerce', 'payments', 'suggestions', paymentId, debounced),
    queryFn: async () => (await api.get<{ data: Suggestions }>(`/payments/${paymentId}/suggestions`, { query: debounced ? { q: debounced } : {} })).data,
  });
  const p = data.data?.payment;
  const money = useMoney(p?.currency ?? f.currency);
  const invoices = data.data?.invoices ?? [];
  const chosen = invoices.find((i) => i.invoiceId === (picked ?? invoices[0]?.invoiceId));
  const idx = queue.indexOf(paymentId);
  const next = queue.find((id, i) => i > idx && id !== paymentId) ?? queue.find((id) => id !== paymentId);

  const match = useCommerceAction(
    () => api.post(`/payments/${paymentId}/match`, { invoiceId: chosen!.invoiceId, sendReceipt: receipt, rememberPayer: remember }),
    { success: t('panel.matched', { number: chosen?.number ?? '' }), onDone: () => (next ? onSwitch(next) : onClose()) },
  );

  const dueText = (d: string | null) => (d ? t('panel.due', { date: userDateTimeFormat(f.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) }) : '');
  const line3 = (i: Suggestion): string => {
    const paid = BigInt(p?.amountMinor ?? '0');
    const bal = BigInt(i.balanceMinor);
    if (paid < bal) return t('panel.partPayment', { left: money((bal - paid).toString()) });
    if (paid > bal) return t('reason.overpayment');
    const days = i.dueDate ? (Date.parse(`${i.dueDate}T00:00:00Z`) - Date.now()) / 86_400_000 : 0;
    return days > 10 ? t('panel.exactNotDue', { weeks: Math.round(days / 7) }) : t('reason.exactAmount');
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('panel.title')}
      subtitle={t('panel.position', { index: Math.max(idx, 0) + 1, total: Math.max(queue.length, 1) })}
      closeLabel={t('panel.close')}
      className="!max-w-[480px]"
      footer={
        <>
          <button type="button" className={relBtn} onClick={() => (next ? onSwitch(next) : onClose())}>{t('panel.skip')}</button>
          <button type="button" className={relPrimary} disabled={!chosen || match.isPending} onClick={() => match.mutate(undefined)}>{chosen ? t('panel.matchTo', { number: chosen.number ?? '' }) : t('panel.match')}</button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-6 py-5">
        {!p ? <Skeleton className="h-24 w-full" /> : (
          <div className="flex flex-col gap-1 rounded-[12px] bg-surface-sunken p-4">
            <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('panel.payment')}</span>
            <span className="text-2xl font-semibold tabular-nums">{money(p.amountMinor, p.currency)}</span>
            <span className="text-[13px] text-slate-strong">{[p.payer, methodLabel(p.method, t).toLowerCase(), p.provider === 'manual' || p.provider === 'log' ? null : providerLabel(p.provider), hm(p.paidAt)].filter(Boolean).join(' · ')}</span>
            <span className="font-mono text-[12px] text-slate">{[p.reference, p.narration ? t('panel.narration', { text: p.narration }) : null].filter(Boolean).join(' · ')}</span>
          </div>
        )}
        <label className="flex h-10 items-center gap-2 rounded-[10px] px-3 text-md text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
          <SearchIcon size={16} aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('panel.search')} aria-label={t('panel.search')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
        </label>
        <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{debounced ? t('panel.results') : t('panel.openFor')}</span>
        {data.isPending ? <Skeleton className="h-20 w-full" /> : invoices.length === 0 ? (
          <p className="m-0 text-md text-slate">{debounced ? t('panel.noResults') : t('panel.noneForPayer')}</p>
        ) : invoices.map((i) => {
          const on = i.invoiceId === chosen?.invoiceId;
          return (
            <button
              key={i.invoiceId}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPicked(i.invoiceId)}
              className={`flex items-start gap-3 rounded-[12px] p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]'}`}
            >
              <span aria-hidden className={`mt-0.5 size-4 flex-none rounded-full ${on ? 'shadow-[inset_0_0_0_5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]'}`} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex justify-between text-md font-semibold"><span className={monoCls}>{i.number}</span><span className="tabular-nums">{money(i.balanceMinor, i.currency)}</span></span>
                <span className="text-[13px] text-slate-strong">{[i.customer, dueText(i.dueDate)].filter(Boolean).join(' · ')}</span>
                <span className="text-[12px] text-slate">{line3(i)}</span>
              </span>
            </button>
          );
        })}
        <div className="flex flex-col gap-2 border-t border-divider pt-3">
          <Checkbox look="table" checked={receipt} onCheckedChange={(c) => setReceipt(c === true)} label={t('panel.receipt')} />
          <Checkbox look="table" checked={remember} onCheckedChange={(c) => setRemember(c === true)} label={t('panel.remember')} />
        </div>
      </div>
    </Sheet>
  );
}
