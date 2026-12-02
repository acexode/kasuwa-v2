/** Scores how likely an open invoice is the one a bank payment settles. Pure, so it is tested without a database. */

export type MatchPayment = { amountMinor: bigint; payerName: string | null; narration: string | null; reference: string | null };
export type MatchInvoice = { id: string; number: string | null; customer: string | null; balanceMinor: bigint; rememberedCompany: boolean };

/** Machine-readable reasons; the web composes the sentence in the viewer's language. */
export type MatchReason = { code: 'numberInNarration' | 'rememberedName' | 'sameName' | 'similarName' | 'exactAmount' | 'partPayment' | 'overpayment'; pct?: number };

const NOISE = new Set(['ltd', 'limited', 'plc', 'nig', 'nigeria', 'co', 'company', 'and', 'the', 'sons', 'enterprises', 'enterprise']);

/** Lower-case, accent-free word list ("Ọ̀yọ́ Agro Allied" -> oyo agro allied). */
export function nameTokens(name: string | null | undefined): string[] {
  if (!name) return [];
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1 && !NOISE.has(w));
}

export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const x = new Set(nameTokens(a));
  const y = new Set(nameTokens(b));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size);
}

export type ScoreOptions = { /** Look for the invoice number in the narration and reference. */ byReference?: boolean };

export function scoreInvoice(p: MatchPayment, inv: MatchInvoice, opts: ScoreOptions = {}): { score: number; reasons: MatchReason[] } {
  const reasons: MatchReason[] = [];
  let score = 0;
  const haystack = `${p.narration ?? ''} ${p.reference ?? ''}`.toLowerCase();
  if ((opts.byReference ?? true) && inv.number && haystack.includes(inv.number.toLowerCase())) { score += 50; reasons.push({ code: 'numberInNarration' }); }
  if (inv.rememberedCompany) { score += 40; reasons.push({ code: 'rememberedName' }); }
  else {
    const sim = nameSimilarity(p.payerName, inv.customer);
    if (sim >= 0.99) { score += 40; reasons.push({ code: 'sameName' }); }
    else if (sim >= 0.5) { score += 25; reasons.push({ code: 'similarName' }); }
  }
  if (inv.balanceMinor > 0n) {
    if (p.amountMinor === inv.balanceMinor) { score += 45; reasons.push({ code: 'exactAmount' }); }
    else if (p.amountMinor < inv.balanceMinor) {
      score += 12;
      reasons.push({ code: 'partPayment', pct: Number((p.amountMinor * 100n) / inv.balanceMinor) });
    } else reasons.push({ code: 'overpayment' });
  }
  return { score: Math.min(score, 99), reasons };
}

/** Best first; ties go to the larger balance so part payments land on the bigger debt. */
export function rankInvoices(p: MatchPayment, invoices: MatchInvoice[], opts: ScoreOptions = {}) {
  return invoices
    .map((inv) => ({ inv, ...scoreInvoice(p, inv, opts) }))
    .sort((a, b) => b.score - a.score || (a.inv.balanceMinor > b.inv.balanceMinor ? -1 : 1));
}

/** Below this the page says "No suggestion" instead of guessing. */
export const SUGGESTION_FLOOR = 30;
