export type BundleComponent = { productId: string; quantity: number; optional?: boolean };
export type BundleDef = { productId: string; bundleType: 'FIXED' | 'CONFIGURABLE'; components: BundleComponent[] };
export type ConfigRule = { ruleType: 'REQUIRES' | 'EXCLUDES'; productId: string; targetProductId: string; message?: string };
export type Violation = { productId: string; targetProductId: string; rule: 'REQUIRES' | 'EXCLUDES'; message: string };

/**
 * Child lines for a bundle line. FIXED bundles always carry every component, priced inside the parent.
 * CONFIGURABLE bundles carry the mandatory components (free) plus the optional ones the rep selected (priced on their own).
 */
export function expandBundle(def: BundleDef, parentQty: number, selectedOptional: string[] = []): { productId: string; quantity: number; priced: boolean }[] {
  const out: { productId: string; quantity: number; priced: boolean }[] = [];
  for (const c of def.components) {
    const quantity = c.quantity * parentQty;
    if (def.bundleType === 'FIXED' || !c.optional) out.push({ productId: c.productId, quantity, priced: false });
    else if (selectedOptional.includes(c.productId)) out.push({ productId: c.productId, quantity, priced: true });
  }
  return out;
}

/** Checks the products on a quote against REQUIRES / EXCLUDES rules. A rule only fires when its subject product is present. */
export function checkConfiguration(productIds: string[], rules: ConfigRule[]): Violation[] {
  const present = new Set(productIds);
  const out: Violation[] = [];
  for (const r of rules) {
    if (!present.has(r.productId)) continue;
    const has = present.has(r.targetProductId);
    if (r.ruleType === 'REQUIRES' && !has) out.push({ productId: r.productId, targetProductId: r.targetProductId, rule: 'REQUIRES', message: r.message ?? 'A required product is missing' });
    if (r.ruleType === 'EXCLUDES' && has) out.push({ productId: r.productId, targetProductId: r.targetProductId, rule: 'EXCLUDES', message: r.message ?? 'These products cannot be sold together' });
  }
  return out;
}
