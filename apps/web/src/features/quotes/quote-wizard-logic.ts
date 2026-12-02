export type WizardSource = 'blank' | 'deal' | 'copy';
export type WizardLine = { key: string; productId: string | null; label: string; description?: string; quantity: number; discountPct: number; unitPriceMinor: string | null };
export type WizardState = { source: WizardSource; dealId: string; copyId: string; name: string; termsOk: boolean; lines: WizardLine[] };

export const STEPS = ['template', 'products', 'send'] as const;
export type Step = (typeof STEPS)[number];

/** Whether the wizard may leave the given step. */
export function canLeave(step: Step, s: WizardState): boolean {
  if (step === 'template') {
    if (!s.termsOk) return false;
    if (s.source === 'deal') return !!s.dealId;
    if (s.source === 'copy') return !!s.copyId && !!s.name.trim();
    return !!s.name.trim();
  }
  if (step === 'products') return s.source === 'deal' || s.lines.every((l) => l.quantity > 0);
  return true;
}

/** A deal brings its own products; the other starts edit the list here. */
export const editsLines = (s: WizardState) => s.source !== 'deal';

/** Body for PUT /quotes/:id/lines and POST /quotes/price. */
export function lineBody(lines: WizardLine[]) {
  return lines.map((l) => ({
    ...(l.productId ? { productId: l.productId } : {}),
    ...(l.description ? { description: l.description } : {}),
    quantity: l.quantity,
    ...(l.discountPct ? { discountPct: l.discountPct } : {}),
    ...(l.unitPriceMinor ? { unitPriceMinor: l.unitPriceMinor } : {}),
  }));
}

type ServerLine = { productId: string | null; parentLineId?: string | null; description: string | null; quantity: string; discountPct: string | null; unitPrice: { amountMinor: string } | null };

/** Lines of an earlier quote as editable drafts. Bundle children are skipped: the bundle parent re-expands on save. */
export function linesFromQuote(src: ServerLine[]): WizardLine[] {
  return src
    .filter((l) => !l.parentLineId)
    .map((l, i) => ({
      key: `c${i}`,
      productId: l.productId,
      label: l.description ?? '',
      description: l.productId ? undefined : (l.description ?? undefined),
      quantity: Number(l.quantity) || 1,
      discountPct: Number(l.discountPct) || 0,
      // A product line re-prices from the price book; a manual line keeps what was typed.
      unitPriceMinor: l.productId ? null : (l.unitPrice?.amountMinor ?? null),
    }));
}
