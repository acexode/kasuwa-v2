import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import wallboards from '../../../messages/en/wallboards.json';
import { setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { useWallboard, type Snapshot } from './use-wallboard';
import { WallboardView } from './wallboard-display';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, wallboards };
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  at: '2026-11-30T10:00:00Z', source: 'computed', callsWaiting: 3, longestWaitSeconds: 90, asaSeconds: 75, ahtSeconds: 240, slaPercent: 82.5, abandonPercent: 8, callsToday: 40, answeredToday: 35,
  agents: { total: 2, byState: { OFFLINE: 0, AVAILABLE: 1, DIALING: 0, ON_CALL: 1, WRAP_UP: 0 }, list: [{ externalAgentId: 'a1', name: 'Ada', state: 'AVAILABLE', since: null }, { externalAgentId: 'a2', state: 'ON_CALL', since: null }] },
  coverage: {}, board: { id: 'b1', name: 'Support', widgets: ['waiting', 'asa', 'aht', 'sla', 'abandon', 'agents'], refreshSeconds: 5 }, ...over,
});

beforeEach(() => { setAccessToken('tok'); setTenant('acme'); });
afterEach(() => { vi.unstubAllGlobals(); setAccessToken(null); setTenant(null); });

describe('WallboardView', () => {
  it('shows a tile per widget and agent state counts', () => {
    renderApp(<WallboardView s={snap()} />, { msgs });
    expect(screen.getByTestId('tile-waiting').textContent).toContain('3');
    expect(screen.getByTestId('tile-asa').textContent).toContain('1m 15s');
    expect(screen.getByTestId('tile-aht').textContent).toContain('4m 0s');
    expect(screen.getByTestId('tile-sla').textContent).toContain('82.5%');
    expect(screen.getByTestId('tile-abandon').textContent).toContain('8%');
    expect(screen.getByTestId('count-ON_CALL').textContent).toContain('1');
    expect(screen.getByText('Ada')).toBeTruthy();
  });

  it('judges the service level against the queue target the API reports', () => {
    renderApp(<WallboardView s={snap({ slaPercent: 82.5, slaTarget: { pct: 90, seconds: 30 } })} />, { msgs });
    expect(screen.getByTestId('tile-sla').textContent).toContain('Target 90% in 30 s');
  });

  it('hides widgets the board does not use and shows a dash for unknown figures', () => {
    renderApp(<WallboardView s={snap({ asaSeconds: null, board: { id: 'b1', name: 'S', widgets: ['asa'], refreshSeconds: 5 } })} />, { msgs });
    expect(screen.getByTestId('tile-asa').textContent).toContain('—');
    expect(screen.queryByTestId('tile-waiting')).toBeNull();
    expect(screen.queryByTestId('count-ON_CALL')).toBeNull();
  });
});

describe('useWallboard', () => {
  it('takes snapshots from the SSE stream', async () => {
    const made: { listeners: Map<string, (e: MessageEvent) => void>; url: string }[] = [];
    vi.stubGlobal('EventSource', class {
      listeners = new Map<string, (e: MessageEvent) => void>();
      onerror: (() => void) | null = null;
      constructor(public url: string) { made.push(this); }
      addEventListener(t: string, fn: (e: MessageEvent) => void) { this.listeners.set(t, fn); }
      close() { /* noop */ }
    });
    const { result } = renderHook(() => useWallboard('b1'));
    const es = made[0]!;
    expect(es.url).toBe('/api/v1/wallboards/b1/stream?access_token=tok&tenant=acme');
    act(() => es.listeners.get('snapshot')!({ data: JSON.stringify(snap({ callsWaiting: 7 })) } as MessageEvent));
    expect(result.current.snapshot?.callsWaiting).toBe(7);
    expect(result.current.mode).toBe('sse');
  });

  it('falls back to polling the snapshot endpoint when the stream fails', async () => {
    const made: { onerror: (() => void) | null }[] = [];
    vi.stubGlobal('EventSource', class {
      onerror: (() => void) | null = null;
      constructor() { made.push(this); }
      addEventListener() { /* noop */ }
      close() { /* noop */ }
    });
    server.use(http.get('/api/v1/wallboards/b1/snapshot', () => HttpResponse.json({ data: snap({ callsWaiting: 4 }) })));
    const { result } = renderHook(() => useWallboard('b1'));
    act(() => made[0]!.onerror?.());
    await waitFor(() => expect(result.current.snapshot?.callsWaiting).toBe(4));
    expect(result.current.mode).toBe('polling');
  });
});
