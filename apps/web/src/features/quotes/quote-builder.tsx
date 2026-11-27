'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Banner, Button, Card, Input, NumberInput, Select, Skeleton, Switch, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { STATUS_COLOR, useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from '@/features/catalog/commerce';

type Quote = Row & {
  name: string; quoteNumber: string | null; status: string; version: number; currency: string; priceBookId: string | null; taxInclusive: boolean; applyWht: boolean;
  expiryDate: string | null; total: Money | null; maxDiscountPct: string | null; baseCurrency: string | null; fxRate: string | null; fxRateDate: string | null; publicToken: string | null;
};
type SavedLine = { id: string; productId: string | null; parentLineId: string | null; description: string | null; quantity: string; unitPrice: Money | null; discountPct: string };
type Product = Row & { name: string; sku: string | null };
type Draft = { key: string; productId: string; description: string; quantity: number; discountPct: number; unitPriceMinor: string | null };
type Priced = {
  lines: { description: string; quantity: string; unitPriceMinor: string; discountPct: string; netMinor: string; taxMinor: string; totalMinor: string; parentIndex: number | null; effectiveDiscountPct: number }[];
  totals: { subtotalMinor: string; discountTotalMinor: string; taxTotalMinor: string; whtTotalMinor: string; totalMinor: string; amountDueMinor: string };
  maxDiscountPct: number;
};

let seq = 0;
const blank = (): Draft => ({ key: `n${seq++}`, productId: '', description: '', quantity: 1, discountPct: 0, unitPriceMinor: null });

/** Debounced value, so live pricing waits for typing to pause. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return v;
}

/** Quote builder: lines are priced on the server as you type (nothing is stored until Save). */
export function QuoteBuilder({ quoteId }: { quoteId: string }) {
  const t = useTranslations('quotes');
  const f = useFormat();
  const quote = useCommerceGet<Quote>(`/records/quote/${quoteId}`);
  const saved = useCommerceGet<SavedLine[]>(`/quotes/${quoteId}/lines`);
  const products = useRecords<Product>('product', { sort: 'name:asc', filter: { isActive: { eq: true } } });
  const [draft, setDraft] = useState<Draft[] | null>(null);
  const [link, setLink] = useState<string | null>(null);

  useEffect(() => {
    if (saved.data && draft === null) {
      setDraft(saved.data.filter((l) => !l.parentLineId).map((l) => ({ key: l.id, productId: l.productId ?? '', description: l.description ?? '', quantity: Number(l.quantity), discountPct: Number(l.discountPct), unitPriceMinor: null })));
    }
  }, [saved.data, draft]);

  const q = quote.data;
  const editable = q?.status === 'DRAFT';
  const payload = useMemo(
    () => ({ currency: q?.currency, priceBookId: q?.priceBookId, taxInclusive: q?.taxInclusive, applyWht: q?.applyWht, lines: (draft ?? []).filter((d) => d.productId || d.unitPriceMinor).map((d) => ({ productId: d.productId || null, description: d.description || undefined, quantity: d.quantity, discountPct: d.discountPct, unitPriceMinor: d.unitPriceMinor })) }),
    [q?.currency, q?.priceBookId, q?.taxInclusive, q?.applyWht, draft],
  );
  const debounced = useDebounced(payload, 300);
  const priced = useQuery({
    queryKey: qk(getTenant(), 'commerce', 'price', debounced),
    queryFn: async () => (await api.post<{ data: Priced }>('/quotes/price', debounced)).data,
    enabled: !!q && editable && debounced.lines.length > 0,
    placeholderData: (prev) => prev,
  });

  const save = useCommerceAction(() => api.put(`/quotes/${quoteId}/lines`, payload), { success: t('saved'), onDone: () => setDraft(null) });
  const submit = useCommerceAction(() => api.post<{ data: { status: string } }>(`/quotes/${quoteId}/submit`), { success: t('submitted') });
  const send = useCommerceAction(() => api.post<{ data: { publicPath: string } }>(`/quotes/${quoteId}/send`), { success: t('sent'), onDone: (r) => setLink(r.data.publicPath) });
  const revise = useCommerceAction(() => api.post<{ data: { id: string } }>(`/quotes/${quoteId}/revise`), { onDone: (r) => { window.location.assign(`/${getTenant()}/quotes/${r.data.id}`); } });
  const share = useCommerceAction(() => api.post<{ data: { publicPath: string } }>(`/quotes/${quoteId}/public-link`), { onDone: (r) => setLink(r.data.publicPath) });
  const toOrder = useCommerceAction(() => api.post<{ data: { id: string } }>(`/orders/from-quote/${quoteId}`), { success: t('orderCreated') });

  if (quote.isLoading || !q || draft === null) return <Skeleton className="m-6 h-64" />;
  const set = (key: string, patch: Partial<Draft>) => setDraft((all) => (all ?? []).map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const needsApproval = (priced.data?.maxDiscountPct ?? Number(q.maxDiscountPct ?? 0)) > 0;
  const totals = priced.data?.totals;
  // Priced lines come back in input order, with bundle children after their parent: top-level ones line up with the active drafts.
  const active = draft.filter((d) => d.productId || d.unitPriceMinor);
  const mainPriced = (priced.data?.lines ?? []).filter((l) => l.parentIndex === null);
  const money = (minor: string | undefined) => f.money({ amountMinor: minor ?? '0', currencyCode: q.currency });

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{q.quoteNumber ?? t('draft')}</span></BreadcrumbSlot>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{q.name}</h1>
        <Tag color={STATUS_COLOR[q.status]}>{t(`status.${q.status}`)}</Tag>
        <span className="text-sm text-fg-muted">{q.quoteNumber} · v{q.version}</span>
        {q.expiryDate && <span className="text-sm text-fg-muted">{t('validUntil', { date: f.date(q.expiryDate) })}</span>}
      </div>
      {q.fxRate && q.baseCurrency && q.baseCurrency !== q.currency && (
        <Banner tone="info">{t('fxLocked', { rate: q.fxRate, from: q.currency, to: q.baseCurrency, date: q.fxRateDate ?? '' })}</Banner>
      )}
      {q.status === 'IN_REVIEW' && <Banner tone="warning">{t('inReview')}</Banner>}

      <Card className="flex flex-col gap-3 p-4">
        {draft.map((d) => {
          const at = active.indexOf(d);
          const row = at >= 0 ? mainPriced[at] : undefined;
          return (
            <div key={d.key} className="flex flex-wrap items-end gap-2">
              <Select aria-label={t('line.product')} className="min-w-48" disabled={!editable} value={d.productId} placeholder={t('line.pickProduct')} onValueChange={(v) => set(d.key, { productId: v })} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
              <NumberInput aria-label={t('line.quantity')} className="w-24" disabled={!editable} min={0} value={d.quantity} onValueChange={(v) => set(d.key, { quantity: v ?? 0 })} />
              <NumberInput aria-label={t('line.discount')} className="w-24" disabled={!editable} min={0} max={100} value={d.discountPct} onValueChange={(v) => set(d.key, { discountPct: v ?? 0 })} />
              <span className="w-32 text-right text-sm" data-testid="line-total">{row ? money(row.totalMinor) : ''}</span>
              {editable && <Button size="sm" variant="ghost" onClick={() => setDraft((all) => (all ?? []).filter((x) => x.key !== d.key))}>{t('line.remove')}</Button>}
            </div>
          );
        })}
        {editable && <div><Button size="sm" variant="secondary" onClick={() => setDraft((all) => [...(all ?? []), blank()])}>{t('line.add')}</Button></div>}
      </Card>

      <Card className="ml-auto flex w-full max-w-sm flex-col gap-1 p-4 text-sm">
        <div className="flex justify-between"><span>{t('totals.subtotal')}</span><span data-testid="subtotal">{totals ? money(totals.subtotalMinor) : q.total ? f.money(q.total) : '-'}</span></div>
        {totals && totals.discountTotalMinor !== '0' && <div className="flex justify-between text-fg-muted"><span>{t('totals.discounts')}</span><span>{money(totals.discountTotalMinor)}</span></div>}
        <div className="flex justify-between"><span>{t('totals.tax')}</span><span data-testid="tax">{totals ? money(totals.taxTotalMinor) : '-'}</span></div>
        {totals && totals.whtTotalMinor !== '0' && <div className="flex justify-between"><span>{t('totals.wht')}</span><span>{money(totals.whtTotalMinor)}</span></div>}
        <div className="flex justify-between border-t border-border pt-1 font-semibold"><span>{t('totals.total')}</span><span data-testid="total">{totals ? money(totals.totalMinor) : q.total ? f.money(q.total) : '-'}</span></div>
        {editable && needsApproval && <p className="text-fg-muted">{t('discountNote', { pct: String(Math.round((priced.data?.maxDiscountPct ?? 0) * 100) / 100) })}</p>}
      </Card>

      <div className="flex flex-wrap gap-2">
        {editable && <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>{t('actions.save')}</Button>}
        {editable && <Button variant="secondary" disabled={submit.isPending} onClick={() => submit.mutate(undefined)}>{t('actions.submit')}</Button>}
        {(q.status === 'APPROVED' || q.status === 'DRAFT') && <Button variant="secondary" disabled={send.isPending} onClick={() => send.mutate(undefined)}>{t('actions.send')}</Button>}
        {['SENT', 'APPROVED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'DRAFT'].includes(q.status) && q.status !== 'ACCEPTED' && <Button variant="ghost" onClick={() => revise.mutate(undefined)}>{t('actions.revise')}</Button>}
        {q.status !== 'DRAFT' && q.status !== 'IN_REVIEW' && <Button variant="ghost" onClick={() => share.mutate(undefined)}>{t('actions.link')}</Button>}
        {q.status === 'ACCEPTED' && <Button variant="primary" onClick={() => toOrder.mutate(undefined)}>{t('actions.toOrder')}</Button>}
      </div>
      {link && (
        <Card className="flex flex-col gap-2 p-3 text-sm">
          <span className="text-fg-muted">{t('publicLink')}</span>
          <Input readOnly aria-label={t('publicLink')} value={`${window.location.origin}/api/v1${link}`} onFocus={(e) => e.currentTarget.select()} />
          <a className="text-primary underline" href={`/api/v1${link}/pdf`}>{t('downloadPdf')}</a>
        </Card>
      )}
      <Switch checked={q.taxInclusive} disabled label={t('taxInclusive')} />
    </div>
  );
}
