import { describe, expect, it } from 'vitest';
import type { FieldMetadata } from '@/lib/contracts';
import { moveBy, nextSlot, resizeBy, resolveCollisions } from '../dashboards/grid-math';
import { fromEditText, toEditText } from './cell-edit';
import { cycleSort, moveField, resolveViewFields } from './view-state';
import { applyTemplate, toTemplate } from '../import/import-api';
import { targetOptions } from '../import/import-wizard';

const f = (apiName: string, type: FieldMetadata['type']): FieldMetadata => ({ id: apiName, objectId: 'o', apiName, label: apiName, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0 });

describe('cell editing', () => {
  it('round-trips money without float error and keeps the currency', () => {
    const cur = f('amount', 'CURRENCY');
    expect(toEditText(cur, { amountMinor: '150050', currencyCode: 'USD' })).toBe('1500.50');
    expect(fromEditText(cur, '1,500.5', { amountMinor: '1', currencyCode: 'USD' })).toEqual({ ok: true, value: { amountMinor: '150050', currencyCode: 'USD' } });
    expect(fromEditText(cur, '0.07', null)).toEqual({ ok: true, value: { amountMinor: '007'.replace(/^0+/, ''), currencyCode: 'NGN' } });
    expect(fromEditText(cur, 'abc', null).ok).toBe(false);
  });
  it('validates and preserves composite sub-fields', () => {
    expect(fromEditText(f('e', 'EMAILS'), 'Bad', null).ok).toBe(false);
    expect(fromEditText(f('e', 'EMAILS'), 'A@x.com', { primaryEmail: 'old@x.com', additionalEmails: ['b@x.com'] })).toEqual({ ok: true, value: { primaryEmail: 'a@x.com', additionalEmails: ['b@x.com'] } });
    expect(fromEditText(f('n', 'FULL_NAME'), 'Ada Obi Eze', null)).toEqual({ ok: true, value: { firstName: 'Ada Obi', lastName: 'Eze' } });
    expect(fromEditText(f('n', 'NUMBER'), '1.5', null).ok).toBe(false);
    expect(fromEditText(f('t', 'TEXT'), '', null)).toEqual({ ok: true, value: null });
  });
});

describe('view state', () => {
  it('cycles sorts and supports multi-sort', () => {
    expect(cycleSort([], 'a')).toEqual([{ field: 'a', dir: 'asc' }]);
    expect(cycleSort([{ field: 'a', dir: 'asc' }], 'a')).toEqual([{ field: 'a', dir: 'desc' }]);
    expect(cycleSort([{ field: 'a', dir: 'desc' }], 'a')).toEqual([]);
    expect(cycleSort([{ field: 'a', dir: 'asc' }], 'b', true)).toEqual([{ field: 'a', dir: 'asc' }, { field: 'b', dir: 'asc' }]);
  });
  it('merges stored fields with metadata and reorders', () => {
    const meta = [f('a', 'TEXT'), f('b', 'TEXT'), f('c', 'TEXT')];
    const r = resolveViewFields(meta, [{ fieldId: 'b', position: 0, width: 100, isVisible: true, aggregateOp: null }, { fieldId: 'gone', position: 1, width: null, isVisible: true, aggregateOp: null }]);
    expect(r.map((x) => [x.fieldId, x.isVisible])).toEqual([['b', true], ['a', false], ['c', false]]);
    expect(moveField(r, 'a', -1).map((x) => x.fieldId)).toEqual(['a', 'b', 'c']);
  });
});

describe('dashboard grid', () => {
  it('moves and resizes in cells, clamped to 12 columns', () => {
    expect(moveBy({ x: 0, y: 0, w: 4, h: 2 }, 250, 150, 100, 75)).toEqual({ x: 3, y: 2, w: 4, h: 2 });
    expect(moveBy({ x: 8, y: 0, w: 4, h: 2 }, 900, -500, 100, 75).x).toBe(8);
    expect(resizeBy({ x: 8, y: 0, w: 2, h: 2 }, 900, 0, 100, 75).w).toBe(4);
  });
  it('pushes overlapping widgets down, keeping the pinned one', () => {
    const out = resolveCollisions([{ id: 'a', grid: { x: 0, y: 0, w: 6, h: 2 } }, { id: 'b', grid: { x: 0, y: 0, w: 6, h: 2 } }], 'b');
    expect(out.find((i) => i.id === 'b')!.grid.y).toBe(0);
    expect(out.find((i) => i.id === 'a')!.grid.y).toBe(2);
    expect(nextSlot(out)).toEqual({ x: 0, y: 4, w: 4, h: 3 });
  });
});

describe('import mapping', () => {
  it('offers sub-field targets and applies templates by header', () => {
    expect(targetOptions([{ apiName: 'name', label: 'Name', type: 'FULL_NAME', isNullable: false }]).map((o) => o.value)).toEqual(['name', 'name.firstName', 'name.lastName']);
    const tpl = toTemplate(['Email', 'X'], [{ column: 0, target: 'emails.primaryEmail' }, { column: 1, target: null }]);
    expect(applyTemplate(['x', 'EMAIL'], tpl)).toEqual([{ column: 0, target: null }, { column: 1, target: 'emails.primaryEmail' }]);
  });
});
