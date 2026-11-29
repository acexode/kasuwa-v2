import { describe, expect, it } from 'vitest';
import { DEFAULT_STAGE_MAP } from './forecast.logic';
import { addDays, aggregateDeals, attentionDeals, calendarQuarter, convertMinor, homeWindows, todayIn, type Rates, type StageKinds } from './home-figures.logic';

const quarter = { from: '2026-10-01', to: '2026-12-31' };
const kinds: StageKinds = { won: new Set(['WON']), lost: new Set(['LOST']), names: new Map([['PROPOSAL', 'Proposal']]) };
const rates: Rates = new Map([['USD', 1500], ['EUR', null]]);
const ngn = (n: number) => ({ amountMinor: String(n), currencyCode: 'NGN' });

describe('windows', () => {
  it('looks back for won and forward for open on rolling ranges, scaling quota by days', () => {
    const w = homeWindows('7d', '2026-11-29', quarter);
    expect(w.closed).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    expect(w.open).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(w.quotaShare).toBeCloseTo(7 / 92);
    expect(homeWindows('today', '2026-11-29', quarter)).toMatchObject({ closed: { from: '2026-11-29', to: '2026-11-29' }, open: { from: '2026-11-29', to: '2026-11-29' } });
    expect(homeWindows('30d', '2026-11-29', quarter).open.to).toBe('2026-12-28');
  });
  it('uses the fiscal quarter, whole quota, for quarter', () => {
    expect(homeWindows('quarter', '2026-11-29', quarter)).toEqual({ closed: quarter, open: quarter, quotaShare: 1 });
  });
  it('knows the calendar quarter and the date in a zone', () => {
    expect(calendarQuarter('2026-11-29')).toEqual(quarter);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(todayIn('Africa/Lagos', new Date('2026-11-29T23:30:00Z'))).toBe('2026-11-30');
    expect(todayIn('Not/AZone', new Date('2026-11-29T23:30:00Z'))).toBe('2026-11-29');
  });
});

describe('convertMinor', () => {
  it('converts with the rate, passes the target through, and refuses without a rate', () => {
    expect(convertMinor({ amountMinor: '200', currencyCode: 'USD' }, 'NGN', rates)).toBe(300000);
    expect(convertMinor(ngn(500), 'NGN', rates)).toBe(500);
    expect(convertMinor({ amountMinor: '200', currencyCode: 'EUR' }, 'NGN', rates)).toBeNull();
    expect(convertMinor({ amountMinor: '200', currencyCode: 'GBP' }, 'NGN', rates)).toBeNull();
    expect(convertMinor(null, 'NGN', rates)).toBeNull();
  });
});

describe('aggregateDeals', () => {
  const windows = homeWindows('7d', '2026-11-29', quarter);
  const run = (deals: Parameters<typeof aggregateDeals>[0], target = 'NGN') => aggregateDeals(deals, { windows, kinds, stageMap: DEFAULT_STAGE_MAP, target, rates });

  it('puts won deals in the closed window and open deals in the open window', () => {
    const r = run([
      { stage: 'WON', amount: ngn(1000), closeDate: '2026-11-25', ownerId: 'a' },
      { stage: 'WON', amount: ngn(7), closeDate: '2026-12-02', ownerId: 'a' }, // won "in the future": outside the closed window
      { stage: 'NEGOTIATION', amount: ngn(400), closeDate: '2026-12-01', ownerId: 'a' },
      { stage: 'PROPOSAL', amount: ngn(300), closeDate: '2026-12-20', ownerId: 'a' }, // beyond the open window
      { stage: 'LOST', amount: ngn(900), closeDate: '2026-11-28', ownerId: 'a' },
    ]);
    expect(r.perOwner.get('a')).toEqual({ CLOSED: 1000, COMMIT: 400, BEST_CASE: 0, PIPELINE: 0 });
    expect(r.openCount).toBe(1);
    expect(r.stages.get('NEGOTIATION')).toEqual({ count: 1, total: 400 });
  });

  it('converts to the chosen currency and flags currencies without a rate', () => {
    const r = run([
      { stage: 'NEGOTIATION', amount: { amountMinor: '100', currencyCode: 'USD' }, closeDate: '2026-12-01', ownerId: 'a' },
      { stage: 'NEGOTIATION', amount: { amountMinor: '100', currencyCode: 'EUR' }, closeDate: '2026-12-01', ownerId: 'a' },
    ]);
    expect(r.perOwner.get('a')!.COMMIT).toBe(150000);
    expect([...r.noRate]).toEqual(['EUR']);
  });
});

describe('attentionDeals', () => {
  const o = { today: '2026-11-29', windowEnd: '2026-12-05', kinds };
  it('keeps stuck or overdue open deals due by the end of the window, oldest first', () => {
    const list = attentionDeals([
      { id: '1', stage: 'PROPOSAL', closeDate: '2026-11-20' },
      { id: '2', stage: 'PROPOSAL', closeDate: '2026-12-02', isRotting: true },
      { id: '3', stage: 'PROPOSAL', closeDate: '2026-12-30', isRotting: true }, // due after the window
      { id: '4', stage: 'WON', closeDate: '2026-11-20' },
      { id: '5', stage: 'PROPOSAL', closeDate: '2026-12-02' }, // fine
      { id: '6', stage: 'PROPOSAL', closeDate: null, isRotting: true },
    ], o);
    expect(list.map((d) => d.id)).toEqual(['1', '2', '6']);
  });
});
