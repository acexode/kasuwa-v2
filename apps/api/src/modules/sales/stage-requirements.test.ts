import { describe, expect, it } from 'vitest';
import { isFilled, missingRequiredFields, movePolicy } from './stage-requirements';

const stages = [
  { key: 'A', type: 'OPEN' as const }, { key: 'B', type: 'OPEN' as const }, { key: 'W', type: 'WON' as const }, { key: 'L', type: 'LOST' as const },
];

describe('isFilled', () => {
  it('treats empties as unfilled and zero/false as answers', () => {
    for (const v of [null, undefined, '', '  ', [], [''], {}, { amountMinor: '', currencyCode: 'NGN' }]) expect(isFilled(v), JSON.stringify(v)).toBe(false);
    for (const v of ['x', 0, false, ['a'], { amountMinor: '100', currencyCode: 'NGN' }, { firstName: 'Ada', lastName: '' }]) expect(isFilled(v), JSON.stringify(v)).toBe(true);
  });
});

describe('missingRequiredFields', () => {
  it('lists the empty ones in the admin order', () => {
    expect(missingRequiredFields({ requiredFields: ['amount', 'closeDate', 'companyId'] }, { closeDate: '2026-12-01' })).toEqual(['amount', 'companyId']);
    expect(missingRequiredFields({ requiredFields: [] }, {})).toEqual([]);
  });
});

describe('movePolicy', () => {
  const base = { stages, pipelineChanged: false, isCreate: false };
  it('enforces forward moves, creates and pipeline changes', () => {
    expect(movePolicy({ ...base, from: 'A', to: stages[1]! })).toBe('enforce');
    expect(movePolicy({ ...base, from: 'B', to: stages[2]! })).toBe('enforce');
    expect(movePolicy({ ...base, from: null, to: stages[0]!, isCreate: true })).toBe('enforce');
    expect(movePolicy({ ...base, from: 'B', to: stages[0]!, pipelineChanged: true })).toBe('enforce');
  });
  it('never blocks backwards or lost', () => {
    expect(movePolicy({ ...base, from: 'B', to: stages[0]! })).toBe('free');
    expect(movePolicy({ ...base, from: 'A', to: stages[3]! })).toBe('free');
    expect(movePolicy({ ...base, from: null, to: stages[3]!, isCreate: true })).toBe('free');
  });
});
