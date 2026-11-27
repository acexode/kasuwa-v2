import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { RecordCache, RECENT_LIMIT } from './cache';
import { applyLowBandwidth, connectionSuggestsLowBandwidth, isLowBandwidth, pollInterval, setLowBandwidth } from './low-bandwidth';
import { clearOfflineData, getRecordOffline, listQueued, patchRecordOffline, syncNow } from './offline-api';
import { isNetworkError, OfflineQueue } from './queue';
import { memoryStore, setAppStore } from './store';

const problem = (status: number) => new ApiError({ title: 'x', status, detail: `status ${status}` });
const job = (path: string, extra: Record<string, unknown> = {}) => ({ tenant: 't', method: 'PATCH' as const, path, body: { a: 1 }, label: path, ...extra });

describe('offline queue', () => {
  it('replays oldest first and removes what was sent', async () => {
    const q = new OfflineQueue(memoryStore());
    await q.enqueue(job('/records/person/1'));
    await new Promise((r) => setTimeout(r, 2));
    await q.enqueue(job('/records/person/2'));
    const order: string[] = [];
    const r = await q.replay(async (w) => { order.push(w.path); });
    expect(order).toEqual(['/records/person/1', '/records/person/2']);
    expect(r).toMatchObject({ sent: 2, conflicts: 0, failed: 0, remaining: 0, offline: false });
    expect(await q.list()).toEqual([]);
  });

  it('parks a 412 as a conflict, keeps it, and holds later writes to the same record', async () => {
    const q = new OfflineQueue(memoryStore());
    await q.enqueue(job('/records/person/1', { ifMatch: 'v1' }));
    await new Promise((r) => setTimeout(r, 2));
    await q.enqueue(job('/records/person/1', { body: { b: 2 } }));
    await q.enqueue(job('/records/person/9'));
    const sent: string[] = [];
    const r = await q.replay(async (w) => { sent.push(w.path); if (w.ifMatch) throw problem(412); });
    expect(sent).toEqual(['/records/person/1', '/records/person/9']); // second write to person/1 is held back, not sent
    expect(r).toMatchObject({ sent: 1, conflicts: 1, remaining: 1 });
    const left = await q.list();
    expect(left.map((j) => j.status).sort()).toEqual(['conflict', 'pending']);
  });

  it('keeps my version: overwrite retries without If-Match', async () => {
    const q = new OfflineQueue(memoryStore());
    const j = await q.enqueue(job('/records/person/1', { ifMatch: 'v1' }));
    await q.replay(async () => { throw problem(412); });
    await q.overwrite(j.id);
    const seen: (string | undefined)[] = [];
    const r = await q.replay(async (w) => { seen.push(w.ifMatch); });
    expect(seen).toEqual([undefined]);
    expect(r.sent).toBe(1);
  });

  it('marks validation failures as failed (kept for the user) and does not retry them forever', async () => {
    const q = new OfflineQueue(memoryStore());
    await q.enqueue(job('/records/person/1'));
    const r = await q.replay(async () => { throw problem(422); });
    expect(r.failed).toBe(1);
    expect((await q.list())[0]).toMatchObject({ status: 'failed', error: 'status 422' });
    expect((await q.replay(async () => { throw new Error('must not run'); })).sent).toBe(0);
  });

  it('stops at the first network error and keeps everything queued', async () => {
    const q = new OfflineQueue(memoryStore());
    await q.enqueue(job('/records/person/1'));
    await q.enqueue(job('/records/person/2'));
    let calls = 0;
    const r = await q.replay(async () => { calls += 1; throw new TypeError('Failed to fetch'); });
    expect(calls).toBe(1);
    expect(r).toMatchObject({ offline: true, remaining: 2 });
    expect(isNetworkError(new TypeError('x'))).toBe(true);
    expect(isNetworkError(problem(503))).toBe(true);
    expect(isNetworkError(problem(422))).toBe(false);
  });
});

describe('record cache', () => {
  it('keeps the most recent records per tenant and evicts the rest', async () => {
    const c = new RecordCache(memoryStore());
    for (let i = 0; i < RECENT_LIMIT + 5; i++) {
      await c.putRecord('t', 'person', { id: `p${i}`, name: `n${i}`, updatedAt: `v${i}` });
      await new Promise((r) => setTimeout(r, 1));
    }
    await c.putRecord('other', 'person', { id: 'x' });
    expect((await c.recent('t', 1000)).length).toBe(RECENT_LIMIT);
    expect(await c.getRecord('t', 'person', 'p0')).toBeUndefined();
    expect((await c.getRecord('t', 'person', `p${RECENT_LIMIT + 4}`))?.updatedAt).toBe(`v${RECENT_LIMIT + 4}`);
    expect(await c.getRecord('other', 'person', 'x')).toBeTruthy();
  });
  it('applies offline edits locally and clears everything on sign-out', async () => {
    const store = memoryStore();
    const c = new RecordCache(store);
    await c.putRecord('t', 'person', { id: 'p1', city: 'Lagos' });
    await c.patchLocal('t', 'person', 'p1', { city: 'Abuja' });
    expect((await c.getRecord('t', 'person', 'p1'))?.record.city).toBe('Abuja');
    await c.putTasks('t', [{ id: 'k1' }]);
    expect((await c.getTasks('t'))?.tasks).toHaveLength(1);
    await new OfflineQueue(store).enqueue(job('/x'));
    await c.clear();
    expect(await c.recent('t')).toEqual([]);
    expect(await c.getTasks('t')).toBeUndefined();
    expect(await new OfflineQueue(store).list()).toEqual([]);
  });
});

describe('offline api wrappers', () => {
  beforeEach(() => {
    setAppStore(memoryStore());
    setAccessToken('tok');
    setTenant('acme');
  });

  it('serves the remembered copy when the network is down, flagged stale', async () => {
    server.use(http.get('/api/v1/records/person/p1', () => HttpResponse.json({ data: { id: 'p1', city: 'Lagos', updatedAt: 'v1' } })));
    expect((await getRecordOffline('person', 'p1')).stale).toBe(false);
    await new Promise((r) => setTimeout(r, 5));
    server.use(http.get('/api/v1/records/person/p1', () => HttpResponse.error()));
    const off = await getRecordOffline('person', 'p1');
    expect(off).toMatchObject({ stale: true, updatedAt: 'v1' });
    expect(off.record.city).toBe('Lagos');
    server.use(http.get('/api/v1/records/person/p2', () => HttpResponse.error()));
    await expect(getRecordOffline('person', 'p2')).rejects.toBeTruthy(); // never seen: no cached copy to show
  });

  it('queues a write made offline with its If-Match, shows it locally, and replays it after reconnect', async () => {
    server.use(http.get('/api/v1/records/person/p1', () => HttpResponse.json({ data: { id: 'p1', city: 'Lagos', updatedAt: 'v1' } })));
    await getRecordOffline('person', 'p1');
    await new Promise((r) => setTimeout(r, 5));
    server.use(http.patch('/api/v1/records/person/p1', () => HttpResponse.error()));
    expect(await patchRecordOffline('person', 'p1', { city: 'Abuja' }, 'v1')).toEqual({ queued: true });
    const [queued] = await listQueued();
    expect(queued).toMatchObject({ method: 'PATCH', ifMatch: 'v1', body: { city: 'Abuja' }, tenant: 'acme' });
    server.use(http.get('/api/v1/records/person/p1', () => HttpResponse.error()));
    const shown = await getRecordOffline('person', 'p1');
    expect(shown.stale).toBe(true);
    expect(shown.record.city).toBe('Abuja'); // the page reflects the queued edit
  });

  it('replays with If-Match and surfaces a 412 as a conflict instead of overwriting', async () => {
    server.use(http.patch('/api/v1/records/person/p1', () => HttpResponse.error()));
    await patchRecordOffline('person', 'p1', { city: 'Abuja' }, 'v1');
    let header: string | null = null;
    server.use(http.patch('/api/v1/records/person/p1', ({ request }) => { header = request.headers.get('if-match'); return HttpResponse.json({ title: 'Precondition Failed', status: 412 }, { status: 412 }); }));
    const r = await syncNow();
    expect(header).toBe('v1');
    expect(r.conflicts).toBe(1);
    expect((await listQueued())[0]!.status).toBe('conflict');
    await clearOfflineData();
    expect(await listQueued()).toEqual([]);
  });

  it('does not queue server rejections', async () => {
    server.use(http.patch('/api/v1/records/person/p1', () => HttpResponse.json({ title: 'Invalid', status: 422 }, { status: 422 })));
    await expect(patchRecordOffline('person', 'p1', { city: '' })).rejects.toMatchObject({ status: 422 });
    expect(await listQueued()).toEqual([]);
  });
});

describe('low-bandwidth mode', () => {
  beforeEach(() => { localStorage.clear(); document.getElementById('kasuwa-low-bandwidth-style')?.remove(); delete document.documentElement.dataset.lowBandwidth; });

  it('follows the browser hint until the user chooses', () => {
    expect(connectionSuggestsLowBandwidth({ connection: { saveData: true } })).toBe(true);
    expect(connectionSuggestsLowBandwidth({ connection: { effectiveType: '2g' } })).toBe(true);
    expect(connectionSuggestsLowBandwidth({ connection: { effectiveType: '4g' } })).toBe(false);
    expect(connectionSuggestsLowBandwidth({})).toBe(false);
    expect(isLowBandwidth()).toBe(false);
    setLowBandwidth(true);
    expect(isLowBandwidth()).toBe(true);
    setLowBandwidth(false);
    expect(isLowBandwidth()).toBe(false);
    setLowBandwidth(null);
    expect(isLowBandwidth()).toBe(false);
  });
  it('hides images through a data attribute and stretches polling', () => {
    applyLowBandwidth(true);
    expect(document.documentElement.dataset.lowBandwidth).toBe('on');
    expect(document.getElementById('kasuwa-low-bandwidth-style')?.textContent).toContain('img:not([data-essential])');
    applyLowBandwidth(false);
    expect(document.documentElement.dataset.lowBandwidth).toBe('off');
    expect(pollInterval(15_000, true)).toBe(60_000);
    expect(pollInterval(15_000, false)).toBe(15_000);
  });
  it('survives blocked storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => setLowBandwidth(true)).not.toThrow();
    spy.mockRestore();
  });
});
