import { describe, expect, it } from 'vitest';
import {
  CurrencyValueSchema, evaluateFilter, fieldValueSchema, isUuid, parseFieldSettings, relativeRange,
  uuidv5, uuidv7, validateFilterShape,
} from './index';

describe('ids', () => {
  it('uuidv7 is valid and strictly increasing', () => {
    const ids = Array.from({ length: 2000 }, () => uuidv7());
    expect(ids.every(isUuid)).toBe(true);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('uuidv5 is deterministic', () => {
    expect(uuidv5('object:company')).toBe(uuidv5('object:company'));
    expect(uuidv5('object:company')).not.toBe(uuidv5('object:person'));
    expect(isUuid(uuidv5('x'))).toBe(true);
  });
});

describe('field values', () => {
  it('normalises currency amounts to string minor units', () => {
    expect(CurrencyValueSchema.parse({ amountMinor: 1500, currencyCode: 'NGN' })).toEqual({ amountMinor: '1500', currencyCode: 'NGN' });
    expect(CurrencyValueSchema.safeParse({ amountMinor: '1.5', currencyCode: 'NGN' }).success).toBe(false);
  });
  it('restricts SELECT to its options', () => {
    const s = fieldValueSchema('SELECT', { options: [{ value: 'A' }, { value: 'B' }] });
    expect(s.safeParse('A').success).toBe(true);
    expect(s.safeParse('C').success).toBe(false);
  });
  it('validates settings per type', () => {
    expect(parseFieldSettings('RATING', { max: 3 }).success).toBe(true);
    expect(parseFieldSettings('RATING', { max: 99 }).success).toBe(false);
  });
});

describe('filter', () => {
  const rec = {
    name: { firstName: 'Ada', lastName: 'Obi' },
    amount: { amountMinor: '5000', currencyCode: 'NGN' },
    tags: ['a', 'b'],
    stage: 'WON',
    closeAt: '2026-03-10T10:00:00Z',
    note: null,
  };
  it('validates shape', () => {
    expect(validateFilterShape({ stage: { eq: 'WON' } })).toEqual([]);
    expect(validateFilterShape({ stage: { wat: 1 } })).toHaveLength(1);
    expect(validateFilterShape({ and: 'x' })).toHaveLength(1);
    expect(validateFilterShape({ stage: { in: 'x' } })).toHaveLength(1);
  });
  it('evaluates operators over composite paths', () => {
    expect(evaluateFilter({ 'name.firstName': { startsWith: 'ad' } }, rec)).toBe(true);
    expect(evaluateFilter({ 'amount.amountMinor': { gt: 4999 } }, rec)).toBe(true);
    expect(evaluateFilter({ 'amount.amountMinor': { between: [1, 10] } }, rec)).toBe(false);
    expect(evaluateFilter({ tags: { contains: 'b' } }, rec)).toBe(true);
    expect(evaluateFilter({ stage: { in: ['LOST', 'WON'] } }, rec)).toBe(true);
    expect(evaluateFilter({ stage: { nin: ['WON'] } }, rec)).toBe(false);
    expect(evaluateFilter({ note: { isEmpty: true } }, rec)).toBe(true);
    expect(evaluateFilter({ or: [{ stage: { eq: 'X' } }, { not: { stage: { eq: 'Y' } } }] }, rec)).toBe(true);
    expect(evaluateFilter({ closeAt: { gte: '2026-03-10', lt: '2026-03-11' } }, rec)).toBe(true);
  });
  it('relative ranges', () => {
    const now = new Date('2026-03-12T12:00:00Z');
    const r = relativeRange({ direction: 'this', unit: 'week' }, now);
    expect(r.from.toISOString()).toBe('2026-03-09T00:00:00.000Z');
    expect(evaluateFilter({ closeAt: { relative: { direction: 'past', unit: 'day', amount: 7 } } }, rec, now)).toBe(true);
    expect(evaluateFilter({ closeAt: { relative: { direction: 'next', unit: 'day', amount: 7 } } }, rec, now)).toBe(false);
  });
});

describe('uuidv5 vector', () => {
  it('matches the RFC 4122 DNS example', () => {
    expect(uuidv5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });
});
