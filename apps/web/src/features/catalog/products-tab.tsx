'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Checkbox, ChevronDownIcon, CheckIcon, DropdownMenu, EmptyState, SearchIcon, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { BodyRow, HeadRow, Pill, Surface, monoCls, relChip, relChipOn } from '@/features/relay/relay-ui';
import { useCommerceAction, useRecords, type Money, type Row } from './commerce';

export type Product = Row & { name: string; sku: string | null; description: string | null; unit: string | null; kind: string; taxCategory: string; billingPeriod: string; listPrice: Money | null; isActive: boolean };
export type ProductStats = { priceBookCount: number; quarter: number; products: { productId: string; priceBooks: number; quotes: number }[] };

const COLS = '40px minmax(0,2fr) 128px 96px 168px 136px 104px 112px 88px';
const KINDS = ['PRODUCT', 'SERVICE', 'BUNDLE', 'PLAN'] as const;
const PERIODS = ['ONE_OFF', 'MONTHLY', 'ANNUAL'] as const;
const TAX = ['STANDARD', 'ZERO_RATED', 'EXEMPT'] as const;

export function useProductStats() {
  return useQuery({ queryKey: qk(getTenant(), 'commerce', 'product-stats'), queryFn: async () => (await api.get<{ data: ProductStats }>('/catalog/product-stats')).data });
}

/** One filter chip: a closed list of choices; "Any" clears it. Active chips take the jade look and show the choice. */
function FilterChip({ label, value, options, onChange, anyLabel }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; anyLabel: string }) {
  const chosen = options.find((o) => o.value === value);
  return (
    <DropdownMenu
      trigger={
        <button type="button" className={`${relChip} ${chosen ? relChipOn : ''}`}>
          {chosen ? `${label}: ${chosen.label}` : label}
          <ChevronDownIcon size={12} aria-hidden />
        </button>
      }
      items={[{ label: anyLabel, icon: value === '' ? <CheckIcon size={14} /> : <span className="size-3.5" />, onSelect: () => onChange('') }, ...options.map((o) => ({ label: o.label, icon: o.value === value ? <CheckIcon size={14} /> : <span className="size-3.5" />, onSelect: () => onChange(o.value) }))]}
    />
  );
}

export function ProductsTab() {
  const t = useTranslations('catalog');
  const f = useFormat();
  const products = useRecords<Product>('product', { sort: 'name:asc', limit: 200 });
  const stats = useProductStats();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [billing, setBilling] = useState('');
  const [tax, setTax] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const setActive = useCommerceAction((v: { ids: string[]; active: boolean }) => Promise.all(v.ids.map((id) => api.patch(`/records/product/${id}`, { isActive: v.active }))), { success: t('list.updated'), onDone: () => setPicked(new Set()) });

  const all = products.data ?? [];
  const needle = q.trim().toLowerCase();
  const rows = all.filter((p) => (!needle || p.name.toLowerCase().includes(needle) || (p.sku ?? '').toLowerCase().includes(needle))
    && (!type || p.kind === type) && (!billing || p.billingPeriod === billing) && (!tax || p.taxCategory === tax)
    && (status === '' || (status === 'ACTIVE' ? p.isActive : !p.isActive)));
  const stat = new Map((stats.data?.products ?? []).map((s) => [s.productId, s]));
  const books = stats.data?.priceBookCount ?? 0;
  const unitText = (p: Product) => (p.unit && p.unit !== 'one-off' ? (/^per\s/i.test(p.unit) ? p.unit : t('list.perUnit', { unit: p.unit })) : '');
  const billingText = (p: Product) => [t(`period.${p.billingPeriod ?? 'ONE_OFF'}`), unitText(p)].filter(Boolean).join(' · ');

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-8 w-[280px] items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)] max-sm:w-full">
          <SearchIcon size={14} aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('list.search')} aria-label={t('list.search')} className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-slate" />
        </label>
        <FilterChip label={t('list.type')} anyLabel={t('list.any')} value={type} onChange={setType} options={KINDS.map((k) => ({ value: k, label: t(`kind.${k}`) }))} />
        <FilterChip label={t('list.billing')} anyLabel={t('list.any')} value={billing} onChange={setBilling} options={PERIODS.map((k) => ({ value: k, label: t(`period.${k}`) }))} />
        <FilterChip label={t('products.taxCategory')} anyLabel={t('list.any')} value={tax} onChange={setTax} options={TAX.map((k) => ({ value: k, label: t(`taxCategory.${k}`) }))} />
        <FilterChip label={t('list.status')} anyLabel={t('list.any')} value={status} onChange={setStatus} options={[{ value: 'ACTIVE', label: t('list.active') }, { value: 'INACTIVE', label: t('inactive') }]} />
        <span className="flex-1" />
        {picked.size > 0 ? (
          <span className="flex items-center gap-3 text-[13px] text-slate">
            {t('list.selected', { count: picked.size })}
            <button type="button" className="font-semibold text-jade-link" disabled={setActive.isPending} onClick={() => setActive.mutate({ ids: [...picked], active: status === 'INACTIVE' })}>{status === 'INACTIVE' ? t('list.activate') : t('list.deactivate')}</button>
          </span>
        ) : <span className="text-[13px] text-slate">{t('list.sorted')}</span>}
      </div>

      {products.isLoading ? <Skeleton className="h-64 w-full" /> : rows.length === 0 ? (
        <Surface className="p-6"><EmptyState title={all.length ? t('list.noMatch') : t('products.empty')} /></Surface>
      ) : (
        <Surface>
          <div role="grid" className="overflow-x-auto">
            <div className="min-w-[1000px]">
              <HeadRow cols={COLS}>
                <span />
                <span>{t('list.product')}</span><span>{t('products.sku')}</span><span>{t('list.type')}</span><span>{t('list.billing')}</span><span className="text-right">{t('products.price')}</span><span>{t('list.priceBooks')}</span><span className="text-right">{t('list.quotes', { q: stats.data?.quarter ?? '' })}</span><span>{t('list.status')}</span>
              </HeadRow>
              {rows.map((p) => {
                const s = stat.get(p.id);
                return (
                  <BodyRow key={p.id} cols={COLS} min={56}>
                    <span className="flex"><Checkbox look="table" aria-label={p.name} checked={picked.has(p.id)} onCheckedChange={(c) => setPicked((cur) => { const n = new Set(cur); if (c === true) n.add(p.id); else n.delete(p.id); return n; })} /></span>
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/${getTenant()}/objects/product/${p.id}`} className="truncate font-semibold hover:underline">{p.name}</Link>
                      {p.description && <span className="truncate text-[12px] text-slate">{p.description}</span>}
                    </span>
                    <span className={`${monoCls} truncate text-slate-strong`}>{p.sku}</span>
                    <Pill tone="neutral" className="rounded-[3px] font-medium">{t(`kind.${p.kind}`)}</Pill>
                    <span className="text-slate-strong">{billingText(p)}</span>
                    <span className="text-right font-semibold tabular-nums">{p.listPrice ? f.money(p.listPrice) : '–'}</span>
                    <span className="text-slate-strong tabular-nums">{s ? t('list.booksOf', { n: s.priceBooks, total: books }) : '–'}</span>
                    <span className="text-right text-slate-strong tabular-nums">{s?.quotes ?? 0}</span>
                    <Pill tone={p.isActive ? 'jade' : 'neutral'}>{p.isActive ? t('list.active') : t('inactive')}</Pill>
                  </BodyRow>
                );
              })}
            </div>
          </div>
        </Surface>
      )}
    </>
  );
}
