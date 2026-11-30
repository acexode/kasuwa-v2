import { describe, expect, it } from 'vitest';
import { nameSimilarity, rankInvoices, scoreInvoice, SUGGESTION_FLOOR } from './match-suggestions';

const pay = (over: Partial<Parameters<typeof scoreInvoice>[0]> = {}) => ({ amountMinor: 18_000_000n, payerName: 'Ọ̀yọ́ Agro Allied', narration: null, reference: 'TRF-77812', ...over });
const inv = (over: Partial<Parameters<typeof scoreInvoice>[1]> = {}) => ({ id: 'a', number: 'INV-2294', customer: 'Oyo Agro Allied Ltd', balanceMinor: 45_000_000n, rememberedCompany: false, ...over });

describe('name similarity', () => {
  it('ignores accents, case and company suffixes', () => {
    expect(nameSimilarity('Ọ̀yọ́ Agro Allied', 'OYO AGRO ALLIED LTD')).toBe(1);
    expect(nameSimilarity('Sunvale Foods', 'Ilorin Bricks')).toBe(0);
    expect(nameSimilarity(null, 'x')).toBe(0);
  });
});

describe('invoice scoring', () => {
  it('reads a smaller payment from the same payer as a part payment', () => {
    const r = scoreInvoice(pay(), inv());
    expect(r.reasons).toEqual([{ code: 'sameName' }, { code: 'partPayment', pct: 40 }]);
    expect(r.score).toBe(52);
  });
  it('rates an exact amount from a known name near-certain, capped below 100', () => {
    const r = scoreInvoice(pay({ amountMinor: 45_000_000n }), inv());
    expect(r.score).toBe(85);
    expect(scoreInvoice(pay({ amountMinor: 45_000_000n, narration: 'pay INV-2294' }), inv()).score).toBe(99);
  });
  it('uses a remembered payer name instead of fuzzy matching', () => {
    const r = scoreInvoice(pay({ payerName: 'A. B. C. Traders' }), inv({ rememberedCompany: true, customer: 'Other Name' }));
    expect(r.reasons[0]).toEqual({ code: 'rememberedName' });
  });
  it('flags an overpayment without rewarding it', () => {
    expect(scoreInvoice(pay({ amountMinor: 99_000_000n }), inv()).reasons).toContainEqual({ code: 'overpayment' });
  });
  it('ranks the better invoice first and falls below the floor for unrelated payers', () => {
    const ranked = rankInvoices(pay({ amountMinor: 18_000_000n }), [inv({ id: 'big' }), inv({ id: 'exact', number: 'INV-2302', balanceMinor: 18_000_000n })]);
    expect(ranked[0]!.inv.id).toBe('exact');
    const none = rankInvoices(pay({ payerName: 'Unknown payer', amountMinor: 800_000n }), [inv({ customer: 'Someone Else', balanceMinor: 45_000_000n })]);
    expect(none[0]!.score).toBeLessThan(SUGGESTION_FLOOR + 1);
  });
});
