export type QuoteStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';

export const QUOTE_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  DRAFT: ['IN_REVIEW', 'APPROVED', 'SENT', 'EXPIRED'],
  IN_REVIEW: ['APPROVED', 'DRAFT'],
  APPROVED: ['SENT', 'EXPIRED', 'DRAFT'],
  SENT: ['ACCEPTED', 'REJECTED', 'EXPIRED'],
  ACCEPTED: [],
  REJECTED: [],
  EXPIRED: [],
};

export const canTransition = (from: QuoteStatus, to: QuoteStatus): boolean => QUOTE_TRANSITIONS[from]?.includes(to) ?? false;

/** A quote needs approval when its largest effective line discount is above the tenant threshold (no threshold means no gate). */
export const needsApproval = (maxDiscountPct: number | null | undefined, thresholdPct: number | null | undefined): boolean =>
  thresholdPct != null && (maxDiscountPct ?? 0) > thresholdPct;

/** Quotes that can still lapse. */
export const isOpenForExpiry = (s: QuoteStatus): boolean => s === 'DRAFT' || s === 'APPROVED' || s === 'SENT';

export const isExpired = (expiryDate: string | null | undefined, today: string): boolean => !!expiryDate && expiryDate < today;
