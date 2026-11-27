'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Card, NumberInput, Select, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from './commerce';

type Product = Row & { name: string; sku: string | null };
type Server = { lines: { id: string; productId: string | null; description: string | null; quantity: string; unitPrice: Money | null; discountPct: string; lineTotal: Money | null }[]; amountOverride: boolean };
type Draft = { key: string; productId: string; quantity: number; discountPct: number };

let seq = 0;
const blank = (): Draft => ({ key: `n${seq++}`, productId: '', quantity: 1, discountPct: 0 });

/**
 * Line items of an opportunity. The opportunity amount follows the line totals (excluding tax) unless the rep switches
 * the override on and types the amount by hand.
 */
export function OpportunityLineItems({ opportunityId }: { opportunityId: string }) {
  const t = useTranslations('catalog.lines');
  const f = useFormat();
  const products = useRecords<Product>('product', { sort: 'name:asc' });
  const server = useCommerceGet<Server>(`/opportunities/${opportunityId}/line-items`);
  const [draft, setDraft] = useState<Draft[] | null>(null);
  const [override, setOverride] = useState<boolean | null>(null);

  useEffect(() => {
    if (server.data && draft === null) setDraft(server.data.lines.map((l) => ({ key: l.id, productId: l.productId ?? '', quantity: Number(l.quantity), discountPct: Number(l.discountPct) })));
  }, [server.data, draft]);

  const save = useCommerceAction(
    () => api.put(`/opportunities/${opportunityId}/line-items`, {
      lines: (draft ?? []).filter((d) => d.productId).map((d) => ({ productId: d.productId, quantity: d.quantity, discountPct: d.discountPct })),
      amountOverride: override ?? server.data?.amountOverride ?? false,
    }),
    { success: t('saved'), onDone: () => setDraft(null) },
  );

  if (server.isLoading || draft === null) return <Skeleton className="h-24" />;
  const set = (key: string, patch: Partial<Draft>) => setDraft((all) => (all ?? []).map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const totals = new Map(server.data?.lines.map((l) => [l.id, l.lineTotal]));
  const isOverride = override ?? server.data?.amountOverride ?? false;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h3 className="font-semibold">{t('title')}</h3>
      {draft.map((d) => (
        <div key={d.key} className="flex flex-wrap items-end gap-2">
          <Select aria-label={t('product')} className="min-w-48" value={d.productId} placeholder={t('pickProduct')} onValueChange={(v) => set(d.key, { productId: v })} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
          <NumberInput aria-label={t('quantity')} className="w-24" min={0} value={d.quantity} onValueChange={(v) => set(d.key, { quantity: v ?? 0 })} />
          <NumberInput aria-label={t('discount')} className="w-24" min={0} max={100} value={d.discountPct} onValueChange={(v) => set(d.key, { discountPct: v ?? 0 })} />
          <span className="w-28 text-right text-sm">{totals.get(d.key) ? f.money(totals.get(d.key)!) : ''}</span>
          <Button size="sm" variant="ghost" onClick={() => setDraft((all) => (all ?? []).filter((x) => x.key !== d.key))}>{t('remove')}</Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" onClick={() => setDraft((all) => [...(all ?? []), blank()])}>{t('add')}</Button>
        <Switch checked={isOverride} onCheckedChange={setOverride} label={t('override')} />
        <Button variant="primary" className="ml-auto" disabled={save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</Button>
      </div>
    </Card>
  );
}
