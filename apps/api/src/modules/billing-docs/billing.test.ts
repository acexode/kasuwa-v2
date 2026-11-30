import { describe, expect, it } from 'vitest';
import { addDays, bucketOf, buildAgeing, daysOverdue } from './ageing';
import { buildIrn, buildQrPayload, LogEInvoiceProvider, NrsMbsProvider } from './einvoice';
import { nextBillDate } from './recurrence';

describe('ageing', () => {
  it('counts whole days past due', () => {
    expect(daysOverdue('2026-01-10', '2026-01-10')).toBe(0);
    expect(daysOverdue('2026-01-10', '2026-02-09')).toBe(30);
    expect(daysOverdue('2026-01-10', '2026-01-01')).toBe(-9);
  });

  it('buckets by days overdue with inclusive upper bounds', () => {
    const due = '2026-01-01';
    expect(bucketOf(due, '2025-12-31')).toBe('CURRENT');
    expect(bucketOf(due, '2026-01-01')).toBe('CURRENT');
    expect(bucketOf(due, '2026-01-02')).toBe('D1_30');
    expect(bucketOf(due, '2026-01-31')).toBe('D1_30');
    expect(bucketOf(due, '2026-02-01')).toBe('D31_60');
    expect(bucketOf(due, '2026-03-02')).toBe('D31_60');
    expect(bucketOf(due, '2026-03-03')).toBe('D61_90');
    expect(bucketOf(due, '2026-04-01')).toBe('D61_90');
    expect(bucketOf(due, '2026-04-02')).toBe('D90_PLUS');
    expect(bucketOf(null, '2030-01-01')).toBe('CURRENT');
  });

  it('groups balances per account and currency, skipping settled invoices', () => {
    const r = buildAgeing([
      { invoiceId: 'a', companyId: 'c1', dueDate: '2026-01-01', balanceMinor: 100n, currency: 'NGN' },
      { invoiceId: 'b', companyId: 'c1', dueDate: '2026-03-20', balanceMinor: 50n, currency: 'NGN' },
      { invoiceId: 'c', companyId: 'c1', dueDate: '2026-01-01', balanceMinor: 7n, currency: 'USD' },
      { invoiceId: 'd', companyId: 'c2', dueDate: '2026-01-01', balanceMinor: 0n, currency: 'NGN' },
      { invoiceId: 'e', companyId: 'c2', dueDate: '2026-01-01', balanceMinor: -5n, currency: 'NGN' },
    ], '2026-04-15');
    expect(r.rows).toHaveLength(2);
    const ngn = r.rows.find((x) => x.currency === 'NGN')!;
    expect(ngn.buckets).toMatchObject({ D90_PLUS: '100', D1_30: '50', CURRENT: '0' });
    expect(ngn.totalMinor).toBe('150');
    expect(r.totals.USD!.D90_PLUS).toBe('7');
    expect(r.totals.NGN!.D90_PLUS).toBe('100');
  });

  it('adds days across month ends', () => {
    expect(addDays('2026-01-31', 14)).toBe('2026-02-14');
    expect(addDays('2026-12-25', 10)).toBe('2027-01-04');
  });
});

describe('recurrence', () => {
  it('advances monthly, clamping to month end and returning to the anchor day', () => {
    expect(nextBillDate('2026-01-31', 'MONTHLY', 1, 31)).toBe('2026-02-28');
    expect(nextBillDate('2026-02-28', 'MONTHLY', 1, 31)).toBe('2026-03-31');
    expect(nextBillDate('2028-01-31', 'MONTHLY', 1, 31)).toBe('2028-02-29');
    expect(nextBillDate('2026-05-15', 'MONTHLY')).toBe('2026-06-15');
  });
  it('handles quarterly, yearly, weekly and multiples', () => {
    expect(nextBillDate('2026-11-30', 'QUARTERLY')).toBe('2027-02-28');
    expect(nextBillDate('2028-02-29', 'YEARLY')).toBe('2029-02-28');
    expect(nextBillDate('2026-12-28', 'WEEKLY')).toBe('2027-01-04');
    expect(nextBillDate('2026-01-10', 'MONTHLY', 3)).toBe('2026-04-10');
    expect(nextBillDate('2026-10-10', 'MONTHLY', 3)).toBe('2027-01-10');
  });
});

describe('e-invoicing sandbox', () => {
  const payload = { invoiceNumber: 'INV-00042', issueDate: '2026-03-05', currency: 'NGN', totalMinor: '107500', taxMinor: '7500', sellerTin: '12345678-0001', buyerName: 'Buyer', lines: [] };

  it('builds a stable IRN from number, seller and date', () => {
    const a = buildIrn('INV-00042', '12345678-0001', '2026-03-05');
    expect(a).toMatch(/^INV00042-[0-9A-F]{8}-20260305$/);
    expect(buildIrn('INV-00042', '12345678-0001', '2026-03-05')).toBe(a);
    expect(buildIrn('INV-00042', '99999999-0001', '2026-03-05')).not.toBe(a);
  });

  it('log driver accepts without any network access and keeps the request for inspection', async () => {
    const p = new LogEInvoiceProvider();
    const r = await p.submit(payload);
    expect(r.status).toBe('ACCEPTED');
    expect(r.irn).toBe(buildIrn('INV-00042', '12345678-0001', '2026-03-05'));
    expect(JSON.parse(Buffer.from(r.qrPayload!, 'base64url').toString())).toMatchObject({ irn: r.irn, total: '107500', cur: 'NGN' });
    expect(buildQrPayload(r.irn!, payload)).toBe(r.qrPayload);
    expect(p.submitted).toHaveLength(1);
    expect((await p.submit({ ...payload, invoiceNumber: '' })).status).toBe('REJECTED');
  });

  it('the live driver refuses instead of pretending', async () => {
    await expect(new NrsMbsProvider().submit()).rejects.toThrow(/not configured/);
  });
});
