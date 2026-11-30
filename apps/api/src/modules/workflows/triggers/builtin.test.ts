import { describe, expect, it } from 'vitest';
import { TriggerRegistry, type TriggerEvent } from '../engine/registry';
import { dateRelativeFilter, nextCronRun, registerBuiltinTriggers, startOfDayInZone } from './builtin';
import { evaluateFilter } from '../shared';

const reg = new TriggerRegistry();
registerBuiltinTriggers(reg);
const now = new Date('2026-03-01T10:00:00Z');
const m = (type: string, settings: Record<string, unknown>, event: TriggerEvent) => reg.get(type)!.matches(settings, event, now);

describe('trigger matchers', () => {
  it('record.created with record filter', () => {
    const s = { object: 'opportunity', filter: { amount: { gt: 100 } } };
    expect(m('record.created', s, { type: 'record.created', object: 'opportunity', payload: { after: { amount: 500 } } })).toBe(true);
    expect(m('record.created', s, { type: 'record.created', object: 'opportunity', payload: { after: { amount: 5 } } })).toBe(false);
    expect(m('record.created', s, { type: 'record.created', object: 'company', payload: { after: { amount: 500 } } })).toBe(false);
    expect(m('record.created', s, { type: 'record.updated', object: 'opportunity', payload: { after: { amount: 500 } } })).toBe(false);
  });
  it('record.updated honours the field filter', () => {
    const s = { object: 'opportunity', fields: ['stage'] };
    expect(m('record.updated', s, { type: 'record.updated', object: 'opportunity', payload: { after: {}, changedFields: ['stage'] } })).toBe(true);
    expect(m('record.updated', s, { type: 'record.updated', object: 'opportunity', payload: { after: {}, changedFields: ['name'] } })).toBe(false);
  });
  it('record.deleted evaluates the filter on the before image; upserted accepts create and update', () => {
    expect(m('record.deleted', { object: 'c', filter: { n: { eq: 1 } } }, { type: 'record.deleted', object: 'c', payload: { before: { n: 1 } } })).toBe(true);
    for (const t of ['record.created', 'record.updated']) expect(m('record.upserted', { object: 'c' }, { type: t, object: 'c', payload: { after: {} } })).toBe(true);
    expect(m('record.upserted', { object: 'c' }, { type: 'record.deleted', object: 'c', payload: { before: {} } })).toBe(false);
  });
  it('manual, webhook, cron, form_submitted', () => {
    expect(m('manual', { object: 'person' }, { type: 'manual', object: 'person', payload: {} })).toBe(true);
    expect(m('manual', { object: 'person' }, { type: 'manual', object: 'company', payload: {} })).toBe(false);
    expect(m('manual', {}, { type: 'manual', payload: {} })).toBe(true);
    expect(m('webhook', {}, { type: 'webhook', payload: { body: {} } })).toBe(true);
    expect(m('cron', {}, { type: 'cron', payload: {} })).toBe(true);
    expect(m('form_submitted', { formId: 'f1' }, { type: 'form_submitted', payload: { formId: 'f1' } })).toBe(true);
    expect(m('form_submitted', { formId: 'f1' }, { type: 'form_submitted', payload: { formId: 'f2' } })).toBe(false);
  });
  it('builds payloads and rejects duplicate registration; extensions can register', () => {
    expect(reg.get('record.updated')!.buildPayload({ type: 'record.updated', object: 'c', recordId: '1', payload: { after: { a: 1 }, before: { a: 0 }, changedFields: ['a'] } })).toMatchObject({ record: { a: 1 }, changedFields: ['a'] });
    expect(() => reg.register(reg.get('manual')!)).toThrow();
    reg.register({ type: 'ext.email_received', matches: () => true, buildPayload: (e) => e.payload });
    expect(reg.types()).toContain('ext.email_received');
  });
});

describe('cron and date-relative', () => {
  it('cron runs in the tenant time zone', () => {
    expect(nextCronRun('0 9 * * *', 'Africa/Lagos', new Date('2026-01-01T00:00:00Z')).toISOString()).toBe('2026-01-01T08:00:00.000Z');
    expect(nextCronRun('0 9 * * *', 'UTC', new Date('2026-01-01T00:00:00Z')).toISOString()).toBe('2026-01-01T09:00:00.000Z');
  });
  it('startOfDayInZone handles offsets', () => {
    expect(startOfDayInZone(new Date('2026-03-01T23:30:00Z'), 'Africa/Lagos').toISOString()).toBe('2026-03-01T23:00:00.000Z');
    expect(startOfDayInZone(new Date('2026-03-01T10:00:00Z'), 'UTC').toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
  it('"3 days before" selects records dated 3 days from today in tenant time', () => {
    const f = dateRelativeFilter({ field: 'closeDate', offsetDays: -3 }, now, 'UTC');
    expect(evaluateFilter(f, { closeDate: '2026-03-04T15:00:00Z' })).toBe(true);
    expect(evaluateFilter(f, { closeDate: '2026-03-05T00:00:00Z' })).toBe(false);
    expect(evaluateFilter(f, { closeDate: '2026-03-03T23:59:00Z' })).toBe(false);
    const after = dateRelativeFilter({ field: 'closeDate', offsetDays: 2 }, now, 'UTC');
    expect(evaluateFilter(after, { closeDate: '2026-02-27T08:00:00Z' })).toBe(true);
  });
});
