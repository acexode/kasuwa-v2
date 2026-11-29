export const PAYMENT_TERM_CODES = ['DUE_ON_RECEIPT', 'NET_7', 'NET_14', 'NET_30', 'NET_60', 'CUSTOM'] as const;
export type PaymentTermCode = (typeof PAYMENT_TERM_CODES)[number];

const FIXED: Record<Exclude<PaymentTermCode, 'CUSTOM'>, number> = { DUE_ON_RECEIPT: 0, NET_7: 7, NET_14: 14, NET_30: 30, NET_60: 60 };

export const isTermCode = (v: unknown): v is PaymentTermCode => typeof v === 'string' && (PAYMENT_TERM_CODES as readonly string[]).includes(v);

/** Days from the issue date to the due date, or null when no terms are set (the workspace default then applies). */
export function termsDays(code: string | null | undefined, customDays?: number | null): number | null {
  if (!isTermCode(code)) return null;
  if (code === 'CUSTOM') return customDays !== null && customDays !== undefined && customDays >= 0 ? customDays : null;
  return FIXED[code];
}

/** Terms for a workspace default of N days: the matching preset when there is one, else custom. */
export function termsFromDays(days: number): { code: PaymentTermCode; days: number } {
  const hit = (Object.entries(FIXED) as [PaymentTermCode, number][]).find(([, d]) => d === days);
  return hit ? { code: hit[0], days } : { code: 'CUSTOM', days };
}

/** Plain-English label used on PDFs and the public pages. The web app renders its own translated label. */
export function termsLabel(code: string | null | undefined, customDays?: number | null): string | null {
  const d = termsDays(code, customDays);
  if (d === null) return null;
  if (d === 0) return 'Due on receipt';
  return code === 'CUSTOM' ? `Net ${d} days` : `Net ${d}`;
}
