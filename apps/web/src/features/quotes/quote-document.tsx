'use client';

import { useTranslations } from 'next-intl';
import { DistributionIcon } from '@kasuwa/ui';
import { amountInWords } from './amount-words';

export type DocLine = { name: string; sku?: string | null; sub?: string | null; quantity: string; unitMinor: string; discountPct: number; totalMinor: string; includes?: string };
export type DocData = {
  number: string; version: number; date: string; validUntil: string | null; currency: string; terms: string | null;
  seller: { name: string; person: string | null; email: string | null };
  buyer: { name: string; contact: string | null };
  lines: DocLine[];
  totals: { subtotal: string; discounts: string; net: string; tax: string; total: string; taxLabel: string };
};

/** Decorative sign-online code: a stable pattern from the quote number, not a scannable QR. */
function pattern(seed: string): boolean[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return Array.from({ length: 100 }, (_, i) => {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const finder = (r < 3 && c < 3) || (r < 3 && c > 6) || (r > 6 && c < 3);
    h = Math.imul(h ^ i, 16777619) >>> 0;
    return finder ? !(r === 1 && c % 9 === 1) : (h & 4) !== 0;
  });
}

const TH = 'border-b-[1.5px] border-[var(--doc-brand)] px-2 py-[7px] text-[9px] font-semibold tracking-[0.08em] text-[var(--doc-brand)]';
const TD = 'border-b border-[var(--doc-rule)] px-2 py-[7px] align-top tabular-nums';

/**
 * The customer's copy of a quote, laid out on A4 (794 x 1123). The paper is always light, whatever the app theme, and the brand colour is the
 * document's own accent (a tenant setting in the long run), so those few values are defined here rather than as app tokens.
 */
export function QuoteDocument({ data, money }: { data: DocData; money: (minor: string) => string }) {
  const t = useTranslations('quotes.doc');
  const dots = pattern(data.number);
  return (
    <div
      style={{ '--doc-brand': '#7A3E1D', '--doc-ink': '#1A1F2B', '--doc-muted': '#5B6476', '--doc-rule': '#E4E6EA' } as React.CSSProperties}
      className="box-border flex h-[1123px] w-[794px] flex-col gap-[22px] bg-white px-[60px] pt-14 pb-11 text-[10.5px] leading-normal text-[var(--doc-ink)]"
    >
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex size-[34px] items-center justify-center rounded-lg bg-[var(--doc-brand)] text-white"><DistributionIcon size={20} /></span>
          <span className="flex flex-col">
            <span className="text-[15px] font-bold tracking-[-0.01em]">{data.seller.name}</span>
          </span>
        </div>
        <div className="text-right">
          <div className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--doc-brand)]">{t('title')}</div>
          <div className="font-mono text-[11px]">{data.number} · v{data.version}</div>
        </div>
      </div>
      <div className="grid grid-cols-[1fr_1fr_170px] gap-6 border-y border-[var(--doc-rule)] py-3.5">
        <div>
          <div className="text-[9px] font-semibold tracking-[0.08em] text-[var(--doc-brand)]">{t('preparedFor')}</div>
          <strong className="text-[11.5px] font-semibold">{data.buyer.name}</strong>
          {data.buyer.contact && <div>{t('attn', { name: data.buyer.contact })}</div>}
        </div>
        <div>
          <div className="text-[9px] font-semibold tracking-[0.08em] text-[var(--doc-brand)]">{t('from')}</div>
          <strong className="text-[11.5px] font-semibold">{data.seller.name}</strong>
          {data.seller.person && <div>{data.seller.person}</div>}
          {data.seller.email && <div>{data.seller.email}</div>}
        </div>
        <div className="flex flex-col gap-[3px]">
          <div className="flex justify-between"><span className="text-[var(--doc-muted)]">{t('date')}</span>{data.date}</div>
          <div className="flex justify-between"><span className="text-[var(--doc-muted)]">{t('validUntil')}</span>{data.validUntil ?? '—'}</div>
          <div className="flex justify-between"><span className="text-[var(--doc-muted)]">{t('currency')}</span><strong className="font-semibold">{data.currency}</strong></div>
        </div>
      </div>
      <table className="w-full border-collapse text-[10.5px]">
        <thead>
          <tr>
            <th className={`${TH} text-left`}>#</th>
            <th className={`${TH} text-left`}>{t('item')}</th>
            <th className={`${TH} text-right`}>{t('qty')}</th>
            <th className={`${TH} text-right`}>{t('unitPrice')}</th>
            <th className={`${TH} text-right`}>{t('discount')}</th>
            <th className={`${TH} text-right`}>{t('amount', { currency: data.currency })}</th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l, i) => (
            <tr key={i}>
              <td className={`${TD} text-left text-[var(--doc-muted)]`}>{i + 1}</td>
              <td className={`${TD} text-left`}>
                <strong className="font-semibold">{l.name}</strong>
                {(l.sku || l.sub) && <div className="text-[9.5px] text-[var(--doc-muted)]">{[l.sku, l.sub].filter(Boolean).join(' · ')}</div>}
                {l.includes && <div className="text-[9.5px] text-[var(--doc-muted)]">{t('includes', { items: l.includes })}</div>}
              </td>
              <td className={`${TD} text-right`}>{l.quantity}</td>
              <td className={`${TD} text-right`}>{money(l.unitMinor)}</td>
              <td className={`${TD} text-right`}>{l.discountPct ? `${l.discountPct}%` : '—'}</td>
              <td className={`${TD} text-right font-semibold`}>{money(l.totalMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-[1fr_260px] gap-8">
        <div className="text-[10px] text-[var(--doc-muted)]">
          <strong className="font-semibold text-[var(--doc-ink)]">{t('inWords')}</strong>
          <br />
          {amountInWords(data.totals.total)}
        </div>
        <div>
          {([['subtotal', data.totals.subtotal], ['discounts', data.totals.discounts], ['net', data.totals.net]] as const).map(([k, v]) => (
            <div key={k} className="flex justify-between py-[3px] text-[10.5px]"><span className="text-[var(--doc-muted)]">{t(k)}</span><span className="tabular-nums">{money(v)}</span></div>
          ))}
          <div className="flex justify-between py-[3px] text-[10.5px]"><span className="text-[var(--doc-muted)]">{data.totals.taxLabel}</span><span className="tabular-nums">{money(data.totals.tax)}</span></div>
          <div className="mt-1 flex justify-between border-t-[1.5px] border-[var(--doc-brand)] pt-2 text-[13px] font-bold">
            <span>{t('total', { currency: data.currency })}</span>
            <span className="tabular-nums text-[var(--doc-brand)]">{money(data.totals.total)}</span>
          </div>
        </div>
      </div>
      {data.terms && (
        <div className="text-[10px]">
          <div className="mb-1 text-[9px] font-semibold tracking-[0.08em] text-[var(--doc-brand)]">{t('note')}</div>
          <div className="whitespace-pre-wrap">{data.terms}</div>
        </div>
      )}
      <div className="mt-auto grid grid-cols-[1fr_1fr_64px] items-end gap-6 border-t border-[var(--doc-rule)] pt-4">
        <div><div className="h-[34px] border-b border-[var(--doc-ink)]" /><span className="text-[var(--doc-muted)]">{t('acceptedFor', { name: data.buyer.name })}</span></div>
        <div><div className="h-[34px] border-b border-[var(--doc-ink)]" /><span className="text-[var(--doc-muted)]">{t('signDate')}</span></div>
        <div className="flex flex-col items-center gap-1">
          <span aria-hidden className="grid grid-cols-[repeat(10,4px)] gap-px p-1 shadow-[inset_0_0_0_1px_var(--doc-rule)]">
            {dots.map((on, i) => <span key={i} className={`size-1 ${on ? 'bg-[var(--doc-ink)]' : 'bg-transparent'}`} />)}
          </span>
          <span className="text-[8px] text-[var(--doc-muted)]">{t('signOnline')}</span>
        </div>
      </div>
      <div className="flex justify-between text-[9px] text-[var(--doc-muted)]"><span>{data.seller.name}</span><span>{t('page', { number: data.number, version: data.version })}</span></div>
    </div>
  );
}
