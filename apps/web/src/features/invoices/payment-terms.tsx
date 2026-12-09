'use client';

import { useTranslations } from 'next-intl';
import { Select } from '@kasuwa/ui';

export const TERM_CODES = ['DUE_ON_RECEIPT', 'NET_7', 'NET_14', 'NET_30', 'NET_60', 'CUSTOM'] as const;
export type TermCode = (typeof TERM_CODES)[number];
export type Terms = { code: TermCode; customDays: string };

const FIXED: Record<Exclude<TermCode, 'CUSTOM'>, number> = { DUE_ON_RECEIPT: 0, NET_7: 7, NET_14: 14, NET_30: 30, NET_60: 60 };

/** Days from issue to due for a terms choice; null while a custom value is not a whole number of days. */
export function daysOf(t: Terms): number | null {
  if (t.code !== 'CUSTOM') return FIXED[t.code];
  return /^\d{1,3}$/.test(t.customDays.trim()) && Number(t.customDays) <= 365 ? Number(t.customDays) : null;
}

/** The workspace default of N days as a terms choice. */
export function termsFromDays(days: number | undefined): Terms {
  const hit = (Object.entries(FIXED) as [TermCode, number][]).find(([, d]) => d === days);
  return hit ? { code: hit[0], customDays: '' } : { code: 'CUSTOM', customDays: days === undefined ? '' : String(days) };
}

/** The body fields the API takes for a terms choice. */
export const termsBody = (t: Terms): { paymentTerms: TermCode; paymentTermsDays?: number } => (t.code === 'CUSTOM' ? { paymentTerms: 'CUSTOM', paymentTermsDays: daysOf(t) ?? 0 } : { paymentTerms: t.code });

/** "2026-11-23" plus N days, on the local calendar. */
export const dueFrom = (days: number, from = new Date()): string => {
  const d = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate() + days));
  return d.toISOString().slice(0, 10);
};

/** Translated label for stored terms: "Net 30", "Due on receipt", "Net 45 days". */
export function useTermsLabel(): (code: string | null | undefined, days?: number | null) => string {
  const t = useTranslations('invoiceDoc');
  return (code, days) => {
    if (!code) return '';
    if (code === 'DUE_ON_RECEIPT' || days === 0) return t('terms.DUE_ON_RECEIPT');
    if (code === 'CUSTOM') return t('terms.customDays', { days: days ?? 0 });
    return t(`terms.${code}`);
  };
}

const fieldBox = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';

/** Payment terms picker: the presets, or a custom number of days. */
export function TermsField({ value, onChange, label }: { value: Terms; onChange: (t: Terms) => void; label: string }) {
  const t = useTranslations('invoiceDoc');
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-[13px] font-medium">{label}</span>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Select aria-label={label} value={value.code} onValueChange={(v) => onChange({ ...value, code: v as TermCode })} options={TERM_CODES.map((c) => ({ value: c, label: t(`terms.${c}`) }))} />
        </div>
        {value.code === 'CUSTOM' && (
          <span className={`${fieldBox} w-24`}>
            <input aria-label={t('terms.customLabel')} inputMode="numeric" value={value.customDays} placeholder={t('terms.days')} onChange={(e) => onChange({ ...value, customDays: e.target.value.replace(/\D/g, '').slice(0, 3) })} className="min-w-0 flex-1 bg-transparent text-right tabular-nums text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
          </span>
        )}
      </div>
    </div>
  );
}
