import { describe, expect, it } from 'vitest';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { addDays, dayOf, eventsByDay, groupRows, monthGrid, moveRow, parseYmd, rescheduleValue, stepAnchor, visibleRange, weekDays, ymd } from './grouping';
import { wipState, withWipLimit } from './kanban-math';
import {
  combineFilters, countConditions, decodeFilter, encodeFilter, fromFilter, newId, operatorsFor, searchFilter, toFilter, type Condition, type Group,
} from './model';

const stage: FieldMetadata = {
  id: '1', objectId: 'o', apiName: 'stage', label: 'Stage', type: 'SELECT', isSystem: false, isCustom: false, isNullable: false, isActive: true, position: 0,
  options: [{ value: 'NEW', label: 'New', position: 0 }, { value: 'WON', label: 'Won', position: 1 }, { value: 'LOST', label: 'Lost', position: 2 }],
};
const row = (id: string, extra: Record<string, unknown>): RecordRow => ({ id, ...extra });

describe('filter model', () => {
  const cond = (field: string, op: Condition['op'], value: unknown): Condition => ({ kind: 'cond', id: newId(), field, op, value });
  const group = (op: 'and' | 'or', children: Group['children'], negate = false): Group => ({ kind: 'group', id: newId(), op, children, negate });

  it('builds nested AND/OR filters and drops incomplete rows', () => {
    const tree = group('and', [
      cond('stage', 'in', ['WON']),
      group('or', [cond('name', 'contains', 'ada'), cond('city', 'eq', ''), cond('amount.amountMinor', 'gte', 100)]),
      cond('closeDate', 'relative', { direction: 'past', unit: 'month', amount: 3 }),
      cond('owner', 'isEmpty', true),
    ]);
    expect(toFilter(tree)).toEqual({
      and: [
        { stage: { in: ['WON'] } },
        { or: [{ name: { contains: 'ada' } }, { 'amount.amountMinor': { gte: 100 } }] },
        { closeDate: { relative: { direction: 'past', unit: 'month', amount: 3 } } },
        { owner: { isEmpty: true } },
      ],
    });
    expect(countConditions(tree)).toBe(5);
  });

  it('collapses single children, handles NOT, and yields {} when empty', () => {
    expect(toFilter(group('and', [cond('a', 'eq', 'x')]))).toEqual({ a: { eq: 'x' } });
    expect(toFilter(group('and', [cond('a', 'eq', 'x')], true))).toEqual({ not: { a: { eq: 'x' } } });
    expect(toFilter(group('and', [cond('a', 'eq', '')]))).toEqual({});
    expect(toFilter(group('or', []))).toEqual({});
  });

  it('round-trips through the tree', () => {
    const f = { and: [{ stage: { in: ['WON'] } }, { or: [{ name: { contains: 'a' } }, { not: { city: { eq: 'Lagos' } } }] }] };
    expect(toFilter(fromFilter(f as never))).toEqual(f);
    expect(toFilter(fromFilter({ age: { gte: 1, lte: 9 } } as never))).toEqual({ and: [{ age: { gte: 1 } }, { age: { lte: 9 } }] });
  });

  it('offers operators by field type', () => {
    expect(operatorsFor('DATE')).toContain('relative');
    expect(operatorsFor('SELECT')).toEqual(['in', 'nin', 'isEmpty', 'isNotEmpty']);
    expect(operatorsFor('BOOLEAN')).toEqual(['eq']);
    expect(operatorsFor('TEXT')).toContain('contains');
    expect(operatorsFor('NUMBER')).toContain('between');
  });

  it('syncs to the URL', () => {
    const f = { name: { contains: 'Zoë ☃' } };
    const s = encodeFilter(f as never)!;
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeFilter(s)).toEqual(f);
    expect(encodeFilter({})).toBeNull();
    expect(decodeFilter('%%%')).toBeNull();
  });

  it('combines view, url and search filters', () => {
    expect(combineFilters(null, {}, undefined)).toBeUndefined();
    expect(combineFilters({ a: { eq: 1 } } as never)).toEqual({ a: { eq: 1 } });
    expect(combineFilters({ a: { eq: 1 } } as never, searchFilter('x', ['name', 'city']))).toEqual({ and: [{ a: { eq: 1 } }, { or: [{ name: { contains: 'x' } }, { city: { contains: 'x' } }] }] });
    expect(searchFilter('  ', ['a'])).toBeNull();
  });
});

describe('grouping', () => {
  const rows = [row('1', { stage: 'WON' }), row('2', { stage: 'NEW' }), row('3', { stage: null }), row('4', { stage: 'WON' })];
  it('groups select fields in option order, keeping empty columns, with an empty bucket last', () => {
    const g = groupRows(rows, stage);
    expect(g.map((x) => [x.key, x.rows.length])).toEqual([['NEW', 1], ['WON', 2], ['LOST', 0], ['__empty__', 1]]);
    expect(groupRows(rows, stage, { hideEmpty: true }).map((x) => x.key)).toEqual(['NEW', 'WON', '__empty__']);
    expect(groupRows(rows, stage, { hidden: ['WON'] }).map((x) => x.key)).not.toContain('WON');
  });
  it('moves a card between columns immutably', () => {
    const next = moveRow(rows, '1', 'stage', 'LOST');
    expect(next[0]!.stage).toBe('LOST');
    expect(rows[0]!.stage).toBe('WON');
    expect(moveRow(rows, '1', 'stage', '__empty__')[0]!.stage).toBeNull();
  });
  it('groups free-text fields alphabetically', () => {
    const f = { ...stage, apiName: 'city', type: 'TEXT' as const, options: null };
    expect(groupRows([row('1', { city: 'b' }), row('2', { city: 'a' })], f).map((g) => g.key)).toEqual(['a', 'b']);
  });
});

describe('calendar math', () => {
  it('builds whole-week month grids for both week starts', () => {
    const g = monthGrid(new Date(2026, 1, 15), 1); // Feb 2026 starts on Sunday
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(ymd(g[0]![0]!)).toBe('2026-01-26');
    expect(ymd(g.at(-1)!.at(-1)!)).toBe('2026-03-01');
    expect(g).toHaveLength(5);
    expect(ymd(monthGrid(new Date(2026, 1, 15), 0)[0]![0]!)).toBe('2026-02-01');
    expect(monthGrid(new Date(2026, 1, 15), 0)).toHaveLength(4);
  });
  it('computes ranges and steps', () => {
    expect(visibleRange(new Date(2026, 5, 10), 'week', 1)).toEqual({ from: '2026-06-08', to: '2026-06-14' });
    expect(visibleRange(new Date(2026, 5, 10), 'day')).toEqual({ from: '2026-06-10', to: '2026-06-10' });
    expect(ymd(stepAnchor(new Date(2026, 0, 31), 'month', 1))).toBe('2026-02-01');
    expect(ymd(addDays(parseYmd('2026-12-31'), 1))).toBe('2027-01-01');
    expect(weekDays(new Date(2026, 5, 10), 1).map(ymd)[0]).toBe('2026-06-08');
  });
  it('places events, including multi-day ones, and respects the time zone', () => {
    const map = eventsByDay([row('a', { s: '2026-03-01T23:30:00Z' }), row('b', { s: '2026-03-02', e: '2026-03-04' })], 's', 'e', 'Africa/Lagos');
    expect(map.get('2026-03-02')!.map((r) => r.id)).toEqual(['a', 'b']);
    expect(map.get('2026-03-04')!.map((r) => r.id)).toEqual(['b']);
    expect(map.has('2026-03-01')).toBe(false);
    expect(dayOf('2026-03-01T23:30:00Z', 'UTC')).toBe('2026-03-01');
  });
  it('reschedules keeping the time of day', () => {
    expect(rescheduleValue('2026-03-01', '2026-03-09', 'DATE')).toBe('2026-03-09');
    const v = rescheduleValue('2026-03-01T10:15:00.000Z', '2026-03-09', 'DATE_TIME');
    expect(new Date(v).getUTCHours()).toBe(10);
    expect(v.slice(0, 10)).toBe('2026-03-09');
  });
});

describe('kanban column limits', () => {
  it('reports where a column stands against its limit', () => {
    expect(wipState(5, undefined)).toBe('none');
    expect(wipState(2, 3)).toBe('ok');
    expect(wipState(3, 3)).toBe('full');
    expect(wipState(4, 3)).toBe('over');
  });

  it('sets, changes and clears one column limit without touching the others', () => {
    const a = withWipLimit(undefined, 'NEW', '4');
    expect(a).toEqual({ NEW: 4 });
    expect(withWipLimit(a, 'WON', '2')).toEqual({ NEW: 4, WON: 2 });
    expect(withWipLimit(a, 'NEW', '')).toBeUndefined();
    expect(withWipLimit(a, 'NEW', '0')).toBeUndefined();
    expect(withWipLimit(a, 'NEW', '2.5')).toBeUndefined();
  });
});
