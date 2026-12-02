'use client';

import { userNumberFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Checkbox, Select, Sheet } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { Seg, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useCommerceAction, useCommerceGet, useRecords, type Row } from './commerce';

type Book = Row & { name: string; currency: string; isStandard: boolean; isActive: boolean };
type Settings = { defaultCurrency: string; taxInclusive: boolean };
type TaxRule = { code: string; kind: string; category: string; rateBps: number };

const fieldBox = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';
const labelCls = 'text-[13px] font-medium';

/** "45,000.00" or "45000" to minor units; null when it is not an amount. */
export function parseAmount(s: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s.replace(/[,\s]/g, ''));
  return m ? BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0') : null;
}

/** New product side panel: identity, billing period, price (with the VAT-inclusive figure) and the price books it joins. */
export function ProductPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('catalog');
  const f = useFormat();
  const settings = useCommerceGet<Settings>('/commerce/settings');
  const rules = useCommerceGet<TaxRule[]>('/commerce/tax-rules');
  const books = useRecords<Book>('priceBook', { sort: 'name:asc' });
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [kind, setKind] = useState<'SERVICE' | 'PRODUCT'>('SERVICE');
  const [period, setPeriod] = useState<'ONE_OFF' | 'MONTHLY' | 'ANNUAL'>('ONE_OFF');
  const [price, setPrice] = useState('');
  const [unit, setUnit] = useState('');
  const [tax, setTax] = useState('STANDARD');
  const [off, setOff] = useState<Set<string>>(new Set());

  const currency = settings.data?.defaultCurrency ?? f.currency;
  const symbol = (userNumberFormat(f.locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value) ?? currency;
  const minor = parseAmount(price);
  const rate = rules.data?.find((r) => r.kind === 'VAT' && r.category === tax)?.rateBps ?? (tax === 'STANDARD' ? 750 : 0);
  const withVat = minor !== null && !settings.data?.taxInclusive && rate > 0 ? minor + (minor * BigInt(rate) + 5000n) / 10000n : null;
  const money = (m: bigint, cur = currency) => f.money({ amountMinor: m.toString(), currencyCode: cur });
  const rateText = `${rate / 100}`;

  const activeBooks = (books.data ?? []).filter((b) => b.isActive);
  const chosenBooks = activeBooks.filter((b) => b.currency === currency && !off.has(b.id));
  const reset = () => { setName(''); setSku(''); setKind('SERVICE'); setPeriod('ONE_OFF'); setPrice(''); setUnit(''); setTax('STANDARD'); setOff(new Set()); };
  const save = useCommerceAction(async () => {
    const listPrice = minor === null ? undefined : { amountMinor: minor.toString(), currencyCode: currency };
    const created = await api.post<{ data: { id: string } }>('/records/product', { name: name.trim(), sku: sku.trim() || undefined, kind, billingPeriod: period, unit: unit.trim() || undefined, taxCategory: tax, listPrice });
    if (listPrice) await Promise.all(chosenBooks.map((b) => api.post('/records/priceBookEntry', { priceBookId: b.id, productId: created.data.id, unitPrice: listPrice })));
  }, { success: t('panel.created'), onDone: () => { reset(); onOpenChange(false); } });

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}
      title={t('panel.title')}
      subtitle={t('panel.subtitle')}
      closeLabel={t('panel.close')}
      className="!max-w-[480px]"
      footer={
        <>
          <button type="button" className={relBtn} onClick={() => onOpenChange(false)}>{t('panel.cancel')}</button>
          <button type="button" className={relPrimary} disabled={!name.trim() || (price !== '' && minor === null) || save.isPending} onClick={() => save.mutate(undefined)}>{t('panel.save')}</button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-6 py-5">
        <label className="flex flex-col gap-1"><span className={labelCls}>{t('products.name')}</span><span className={fieldBox}><input value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-focus" /></span></label>
        <div className="flex gap-3">
          <label className="flex w-[200px] flex-col gap-1"><span className={labelCls}>{t('products.sku')}</span><span className={fieldBox}><input value={sku} onChange={(e) => setSku(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-focus" /></span></label>
          <div className="flex flex-col gap-1"><span className={labelCls}>{t('list.type')}</span><Seg size={32} label={t('list.type')} value={kind} onChange={setKind} options={[{ value: 'SERVICE', label: t('kind.SERVICE') }, { value: 'PRODUCT', label: t('kind.PRODUCT') }]} /></div>
        </div>
        <div className="flex flex-col gap-1"><span className={labelCls}>{t('list.billing')}</span><Seg className="w-full" size={32} label={t('list.billing')} value={period} onChange={setPeriod} options={(['ONE_OFF', 'MONTHLY', 'ANNUAL'] as const).map((p) => ({ value: p, label: t(`period.${p}`) }))} /></div>
        <div className="flex gap-3">
          <label className="flex w-[200px] flex-col gap-1">
            <span className={labelCls}>{t('products.price')}</span>
            <span className={fieldBox}>
              <span aria-hidden className="-ml-3 mr-3 flex h-full items-center border-r border-ring-control px-3 text-[13px] text-slate">{symbol}</span>
              <input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} onBlur={() => minor !== null && setPrice(userNumberFormat(f.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(minor) / 100))} className="min-w-0 flex-1 bg-transparent tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-focus" />
            </span>
            {withVat !== null && <span className="text-[12px] text-slate">{t('panel.withVat', { amount: money(withVat) })}</span>}
          </label>
          <label className="flex w-[200px] flex-col gap-1"><span className={labelCls}>{t('panel.unit')}</span><span className={fieldBox}><input value={unit} placeholder={t('panel.unitHint')} onChange={(e) => setUnit(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" /></span></label>
        </div>
        <div className="flex flex-col gap-1">
          <span className={labelCls}>{t('products.taxCategory')}</span>
          <Select value={tax} onValueChange={setTax} aria-label={t('products.taxCategory')} options={(['STANDARD', 'ZERO_RATED', 'EXEMPT'] as const).map((v) => ({ value: v, label: v === 'STANDARD' ? t('panel.taxStandard', { rate: rateText }) : t(`taxCategory.${v}`) }))} />
        </div>
        {activeBooks.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className={labelCls}>{t('panel.books')}</span>
            {activeBooks.map((b) => {
              const same = b.currency === currency;
              return (
                <Checkbox
                  key={b.id}
                  look="table"
                  disabled={!same}
                  checked={same && !off.has(b.id)}
                  onCheckedChange={(c) => setOff((cur) => { const n = new Set(cur); if (c === true) n.delete(b.id); else n.add(b.id); return n; })}
                  label={<span className="flex items-center gap-2">{b.name}{b.isStandard ? ` · ${t('books.standard')}` : ''}<span className="text-slate tabular-nums">{same ? (minor !== null ? money(minor, b.currency) : '') : t('panel.setLater')}</span></span>}
                />
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}
