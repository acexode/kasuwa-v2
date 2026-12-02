import { describe, expect, it } from 'vitest';
import { diffFields, fieldLabel, resolvedBody, showValue } from './conflict-logic';
import { OfflineQueue } from './queue';
import { memoryStore } from './store';

describe('offline conflict fields', () => {
  it('lists only the fields whose server value differs from my edit', () => {
    const d = diffFields({ name: 'Acme', stage: 'won', amount: 5 }, { name: 'Acme', stage: 'lost', amount: 7 });
    expect(d.map((x) => x.field)).toEqual(['stage', 'amount']);
    expect(d[0]).toEqual({ field: 'stage', mine: 'won', theirs: 'lost' });
  });
  it('resends only the fields I picked, defaulting to mine', () => {
    const d = diffFields({ stage: 'won', amount: 5 }, { stage: 'lost', amount: 7 });
    expect(resolvedBody(d, { stage: 'theirs' })).toEqual({ amount: 5 });
    expect(resolvedBody(d, { stage: 'theirs', amount: 'theirs' })).toEqual({});
  });
  it('formats values and labels', () => {
    expect(showValue(null)).toBe('');
    expect(showValue({ a: 1 })).toBe('{"a":1}');
    expect(fieldLabel('closeDate')).toBe('Close date');
  });
});

describe('OfflineQueue.resolve', () => {
  const job = { tenant: 't', method: 'PATCH' as const, path: '/records/deal/1', body: { stage: 'won', amount: 5 }, ifMatch: 'old', label: 'deal' };
  it('replaces the body with the picked fields and the fresh If-Match, and re-queues it as pending', async () => {
    const q = new OfflineQueue(memoryStore());
    const j = await q.enqueue(job);
    await q.resolve(j.id, { amount: 5 }, 'new');
    const [after] = await q.list();
    expect(after).toMatchObject({ body: { amount: 5 }, ifMatch: 'new', status: 'pending' });
  });
  it('drops the write when every field was taken from the server', async () => {
    const q = new OfflineQueue(memoryStore());
    const j = await q.enqueue(job);
    await q.resolve(j.id, {}, 'new');
    expect(await q.list()).toHaveLength(0);
  });
});
