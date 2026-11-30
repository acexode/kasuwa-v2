'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, CurrencyInput, Field, Input, NumberInput, Select, Skeleton, Switch, Tag, type MoneyValue } from '@kasuwa/ui';
import { PlusIcon, DownloadIcon } from '@kasuwa/ui';
import { useRouter } from 'next/navigation';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { Crumbs, RelayHeader, RelayPage, RelayTabs, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { ProductPanel } from './product-panel';
import { ProductsTab, useProductStats, type Product } from './products-tab';
import { useCommerceAction, useCommerceGet, useRecords, type Money, type Row } from './commerce';

type Book = Row & { name: string; currency: string; segment: string | null; isStandard: boolean; isActive: boolean };
type Entry = { id: string; productId: string; name: string; sku: string | null; unitPrice: Money | null };
type Schedule = Row & { name: string; mode: string; productId: string | null; tiers: { from: number; to?: number | null; discountPct: number }[] | null };
type Settings = { defaultCurrency: string; taxInclusive: boolean; paymentTermsDays: number; quoteValidityDays: number; discountThresholdPct: number | null };

function PriceBooksTab() {
  const t = useTranslations('catalog');
  const f = useFormat();
  const books = useRecords<Book>('priceBook');
  const products = useRecords<Product>('product', { sort: 'name:asc' });
  const [bookId, setBookId] = useState('');
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('NGN');
  const [productId, setProductId] = useState('');
  const [price, setPrice] = useState<MoneyValue>(null);
  const book = books.data?.find((b) => b.id === bookId);
  const entries = useCommerceGet<Entry[]>(`/catalog/price-books/${bookId}/entries`, !!bookId);
  const createBook = useCommerceAction(() => api.post('/records/priceBook', { name, currency }), { onDone: () => setName('') });
  const addEntry = useCommerceAction(() => api.post('/records/priceBookEntry', { priceBookId: bookId, productId, unitPrice: { amountMinor: price!.amountMinor, currencyCode: book!.currency } }), {
    success: t('books.entryAdded'), onDone: () => { setProductId(''); setPrice(null); },
  });
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label={t('books.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('books.currency')}>{(id) => <Input id={id} className="w-24" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />}</Field>
        <Button variant="primary" disabled={!name || currency.length !== 3} onClick={() => createBook.mutate(undefined)}>{t('books.add')}</Button>
      </Card>
      <div className="flex flex-wrap gap-2">
        {books.data?.map((b) => (
          <Button key={b.id} size="sm" variant={b.id === bookId ? 'primary' : 'secondary'} onClick={() => setBookId(b.id)}>
            {b.name} ({b.currency}){b.isStandard ? ` · ${t('books.standard')}` : ''}
          </Button>
        ))}
      </div>
      {book && (
        <Card className="flex flex-col gap-3 p-4">
          <h3 className="font-semibold">{t('books.entries', { name: book.name })}</h3>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t('books.product')}>{(id) => <Select id={id} value={productId} placeholder={t('books.pickProduct')} onValueChange={setProductId} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />}</Field>
            <Field label={t('products.price')}>{(id) => <CurrencyInput id={id} value={price} defaultCurrency={book.currency} currencies={[book.currency]} onValueChange={setPrice} />}</Field>
            <Button disabled={!productId || !price} onClick={() => addEntry.mutate(undefined)}>{t('books.addEntry')}</Button>
          </div>
          {entries.isLoading ? <Skeleton className="h-16" /> : (
            <ul className="divide-y divide-border text-sm">
              {entries.data?.map((e) => <li key={e.id} className="flex justify-between py-1"><span>{e.name}{e.sku ? ` (${e.sku})` : ''}</span><span>{e.unitPrice ? f.money(e.unitPrice) : '-'}</span></li>)}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

type Tier = { from: number; to: number | null; discountPct: number };

function DiscountsTab() {
  const t = useTranslations('catalog');
  const schedules = useRecords<Schedule>('discountSchedule');
  const products = useRecords<Product>('product', { sort: 'name:asc' });
  const [name, setName] = useState('');
  const [mode, setMode] = useState('VOLUME');
  const [productId, setProductId] = useState('');
  const [tiers, setTiers] = useState<Tier[]>([{ from: 1, to: 9, discountPct: 0 }, { from: 10, to: null, discountPct: 5 }]);
  const create = useCommerceAction(() => api.post('/records/discountSchedule', { name, mode, productId: productId || undefined, tiers }), { success: t('discounts.created'), onDone: () => setName('') });
  const setTier = (i: number, patch: Partial<Tier>) => setTiers((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('discounts.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('discounts.mode')}>{(id) => <Select id={id} value={mode} onValueChange={setMode} options={['VOLUME', 'SLAB', 'RANGE'].map((v) => ({ value: v, label: t(`discounts.modes.${v}`) }))} />}</Field>
          <Field label={t('books.product')}>{(id) => <Select id={id} value={productId} placeholder={t('discounts.anyProduct')} onValueChange={setProductId} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />}</Field>
        </div>
        <p className="text-sm text-fg-muted">{t(`discounts.help.${mode}`)}</p>
        {tiers.map((tier, i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <Field label={t('discounts.from')}>{(id) => <NumberInput id={id} value={tier.from} onValueChange={(v) => setTier(i, { from: v ?? 0 })} />}</Field>
            <Field label={t('discounts.to')}>{(id) => <NumberInput id={id} value={tier.to} onValueChange={(v) => setTier(i, { to: v })} />}</Field>
            <Field label={t('discounts.pct')}>{(id) => <NumberInput id={id} value={tier.discountPct} onValueChange={(v) => setTier(i, { discountPct: v ?? 0 })} />}</Field>
            <Button size="sm" variant="ghost" onClick={() => setTiers((all) => all.filter((_, j) => j !== i))}>{t('discounts.removeTier')}</Button>
          </div>
        ))}
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setTiers((all) => [...all, { from: (all.at(-1)?.to ?? all.at(-1)?.from ?? 0) + 1, to: null, discountPct: 0 }])}>{t('discounts.addTier')}</Button>
          <Button variant="primary" disabled={!name || !tiers.length} onClick={() => create.mutate(undefined)}>{t('discounts.save')}</Button>
        </div>
      </Card>
      <ul className="flex flex-col gap-2">
        {schedules.data?.map((s) => (
          <li key={s.id}><Card className="p-3 text-sm"><strong>{s.name}</strong> <Tag>{t(`discounts.modes.${s.mode}`)}</Tag> <span className="text-fg-muted">{(s.tiers ?? []).map((x) => `${x.from}${x.to ? `-${x.to}` : '+'}: ${x.discountPct}%`).join(' · ')}</span></Card></li>
        ))}
      </ul>
    </div>
  );
}

function SettingsTab() {
  const t = useTranslations('catalog');
  const s = useCommerceGet<Settings>('/commerce/settings');
  const [draft, setDraft] = useState<Partial<Settings>>({});
  const save = useCommerceAction(() => api.put('/commerce/settings', draft), { success: t('settings.saved'), onDone: () => setDraft({}) });
  if (!s.data) return <Skeleton className="h-32" />;
  const v = { ...s.data, ...draft };
  return (
    <Card className="flex max-w-xl flex-col gap-3 p-4">
      <Field label={t('settings.currency')}>{(id) => <Input id={id} maxLength={3} value={v.defaultCurrency} onChange={(e) => setDraft({ ...draft, defaultCurrency: e.target.value.toUpperCase() })} />}</Field>
      <Switch checked={v.taxInclusive} onCheckedChange={(c) => setDraft({ ...draft, taxInclusive: c })} label={t('settings.taxInclusive')} />
      <Field label={t('settings.terms')}>{(id) => <NumberInput id={id} value={v.paymentTermsDays} onValueChange={(n) => setDraft({ ...draft, paymentTermsDays: n ?? 0 })} />}</Field>
      <Field label={t('settings.validity')}>{(id) => <NumberInput id={id} value={v.quoteValidityDays} onValueChange={(n) => setDraft({ ...draft, quoteValidityDays: n ?? 1 })} />}</Field>
      <Field label={t('settings.threshold')} hint={t('settings.thresholdHint')}>{(id) => <NumberInput id={id} value={v.discountThresholdPct} onValueChange={(n) => setDraft({ ...draft, discountThresholdPct: n })} />}</Field>
      <div><Button variant="primary" disabled={!Object.keys(draft).length || save.isPending} onClick={() => save.mutate(undefined)}>{t('settings.save')}</Button></div>
    </Card>
  );
}

type TaxRule = { code: string; kind: string; category: string; rateBps: number };

/** Product catalogue: full-width product table, with price books, discounts and tax settings as tabs. "New product" opens a side panel. */
export function CatalogPage() {
  const t = useTranslations('catalog');
  const router = useRouter();
  const [tab, setTab] = useState('products');
  const [creating, setCreating] = useState(false);
  const stats = useProductStats();
  const settings = useCommerceGet<Settings>('/commerce/settings');
  const rules = useCommerceGet<TaxRule[]>('/commerce/tax-rules');
  const books = useRecords<Book>('priceBook');
  const schedules = useRecords<Schedule>('discountSchedule');
  const products = useRecords<Product>('product', { sort: 'name:asc', limit: 200 });

  const rate = rules.data?.find((r) => r.kind === 'VAT' && r.category === 'STANDARD')?.rateBps;
  const standard = books.data?.find((b) => b.isStandard) ?? books.data?.[0];
  const subtitle = settings.data && rate !== undefined
    ? [t(settings.data.taxInclusive ? 'header.vatIncl' : 'header.vatExcl', { rate: rate / 100 }), standard ? t('header.defaultBook', { currency: standard.currency }) : null].filter(Boolean).join(' · ')
    : ' ';

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader
        title={t('title')}
        count={products.data?.length}
        subtitle={subtitle}
        actions={
          <>
            <button type="button" className={relBtn} onClick={() => router.push(`/${getTenant()}/objects/product/import`)}><DownloadIcon size={16} aria-hidden />{t('header.import')}</button>
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} aria-hidden />{t('header.new')}</button>
          </>
        }
      />
      <RelayTabs
        label={t('title')}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'products', label: t('tabs.products'), count: products.data?.length },
          { key: 'books', label: t('tabs.books'), count: stats.data?.priceBookCount },
          { key: 'discounts', label: t('tabs.discounts'), count: schedules.data?.length },
          { key: 'settings', label: t('tabs.settings') },
        ]}
      />
      {tab === 'products' && <ProductsTab />}
      {tab === 'books' && <PriceBooksTab />}
      {tab === 'discounts' && <DiscountsTab />}
      {tab === 'settings' && <SettingsTab />}
      <ProductPanel open={creating} onOpenChange={setCreating} />
    </RelayPage>
  );
}
