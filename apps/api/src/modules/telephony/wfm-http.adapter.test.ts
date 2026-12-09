import { describe, expect, it, vi } from 'vitest';
import type { RequestContext } from '../../core/request-context/request-context';
import { HttpWfmAdapter, unconfiguredWfm, wfmFromEnv } from './wfm-http.adapter';

const ctx = { tenantId: 't1' } as RequestContext;
const from = new Date('2026-11-01T00:00:00Z');
const to = new Date('2026-11-08T00:00:00Z');

describe('wfm http adapter', () => {
  it('is unconfigured without WFM_BASE_URL and configured with it', async () => {
    expect(wfmFromEnv({})).toBe(unconfiguredWfm);
    expect(await unconfiguredWfm.adherenceHistory(ctx, ['m1'], from, to)).toEqual({ configured: false, rows: [] });
    expect(wfmFromEnv({ WFM_BASE_URL: 'https://wfm.test' })).toBeInstanceOf(HttpWfmAdapter);
  });

  it('asks for history with the key and clamps percentages', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ rows: [{ memberId: 'm1', adherencePct: 91.6 }, { memberId: 'm2', adherencePct: 140 }, { memberId: 'm3', adherencePct: null }] })));
    const a = new HttpWfmAdapter('https://wfm.test/', 'k', f as unknown as typeof fetch);
    const r = await a.adherenceHistory(ctx, ['m1', 'm2', 'm3'], from, to);
    expect(r).toEqual({ configured: true, rows: [{ memberId: 'm1', adherencePct: 92 }, { memberId: 'm2', adherencePct: 100 }, { memberId: 'm3', adherencePct: null }] });
    const call = f.mock.calls[0] as unknown as [URL, { headers: Record<string, string> }];
    expect(call[0].pathname).toBe('/adherence/history');
    expect(call[0].searchParams.get('members')).toBe('m1,m2,m3');
    expect(call[1].headers.authorization).toBe('Bearer k');
  });

  it('degrades to no rows when the WFM system fails', async () => {
    const a = new HttpWfmAdapter('https://wfm.test', undefined, (async () => new Response('x', { status: 500 })) as unknown as typeof fetch);
    expect(await a.adherenceHistory(ctx, ['m1'], from, to)).toEqual({ configured: true, rows: [] });
  });
});
