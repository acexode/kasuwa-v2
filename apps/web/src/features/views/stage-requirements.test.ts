import { describe, expect, it } from 'vitest';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import type { Stage } from '@/features/sales/api';
import { gateItemsFor, gateSize } from './stage-requirements';

const st = (key: string, over: Partial<Stage> = {}): Stage => ({
  id: key, key, name: key, probability: 0, type: 'OPEN', rotAfterDays: null, color: null, checklist: [], tips: null, position: 0, requiredFields: [], ...over,
});
const stages = [st('NEW'), st('QUOTED', { requiredFields: ['amount', 'closeDate'], checklist: [{ id: 'c1', label: 'Send quote' }] }), st('WON', { type: 'WON' }), st('LOST', { type: 'LOST', requiredFields: ['closeDate'] })];
const fields = [{ apiName: 'amount', label: 'Amount' }, { apiName: 'closeDate', label: 'Close date' }] as FieldMetadata[];
const row = (over: Record<string, unknown> = {}) => ({ id: 'd1', stage: 'NEW', ...over }) as RecordRow;

describe('gateItemsFor', () => {
  it('lists the checklist then each empty required field, asked for inline', () => {
    const items = gateItemsFor(stages, 'QUOTED', row({ amount: { amountMinor: '100', currencyCode: 'NGN' } }), 'NEW', fields);
    expect(items).toEqual([{ id: 'c1', label: 'Send quote' }, { id: 'field:closeDate', label: 'Close date', field: 'closeDate' }]);
  });

  it('asks for nothing when the fields are filled and there is no checklist', () => {
    expect(gateItemsFor(stages, 'WON', row(), 'QUOTED', fields)).toEqual([]);
  });

  it('does not ask for required fields on a backwards move or a move to Lost', () => {
    expect(gateItemsFor(stages, 'NEW', row({ stage: 'QUOTED' }), 'QUOTED', fields)).toEqual([]);
    expect(gateItemsFor(stages, 'LOST', row(), 'NEW', fields)).toEqual([]);
    expect(gateItemsFor(stages, 'QUOTED', row({ stage: 'WON' }), 'WON', fields).map((i) => i.id)).toEqual(['c1']);
  });

  it('counts the lock badge', () => {
    expect(gateSize(stages[1]!)).toBe(3);
  });
});
