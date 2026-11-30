'use client';

import { useEffect, useState } from 'react';
import { api, getAccessToken, getTenant } from '@/lib/api';

export type AgentState = 'OFFLINE' | 'AVAILABLE' | 'DIALING' | 'ON_CALL' | 'WRAP_UP';
export type Snapshot = {
  at: string; source: string; callsWaiting: number; longestWaitSeconds: number; asaSeconds: number | null; ahtSeconds: number | null; slaPercent: number | null; slaTarget?: { pct: number; seconds: number };
  abandonPercent: number | null; callsToday: number; answeredToday: number;
  agents: { total: number; byState: Record<AgentState, number>; list: { externalAgentId: string; name?: string; state: AgentState; since: string | null }[] };
  coverage: Record<string, string>;
  board: { id: string; name: string; widgets: string[]; refreshSeconds: number };
};

/** Live snapshot over SSE (`event: snapshot`); falls back to polling the snapshot endpoint if the stream fails. */
export function useWallboard(id: string): { snapshot: Snapshot | null; mode: 'sse' | 'polling'; error: boolean } {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [mode, setMode] = useState<'sse' | 'polling'>('sse');
  const [error, setError] = useState(false);

  useEffect(() => {
    let es: EventSource | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const poll = () => {
      setMode('polling');
      const tick = () => api.get<{ data: Snapshot }>(`/wallboards/${id}/snapshot`).then((r) => { if (!stopped) { setSnapshot(r.data); setError(false); } }).catch(() => { if (!stopped) setError(true); });
      void tick();
      timer = setInterval(() => void tick(), 5000);
    };
    const token = getAccessToken();
    const tenant = getTenant();
    if (!token || !tenant || typeof EventSource === 'undefined') {
      poll();
    } else {
      es = new EventSource(`/api/v1/wallboards/${id}/stream?access_token=${encodeURIComponent(token)}&tenant=${encodeURIComponent(tenant)}`);
      es.addEventListener('snapshot', (ev) => {
        try { setSnapshot(JSON.parse((ev as MessageEvent).data as string) as Snapshot); setError(false); } catch { /* ignore */ }
      });
      es.onerror = () => { es?.close(); es = undefined; if (!stopped && !timer) poll(); };
    }
    return () => { stopped = true; es?.close(); if (timer) clearInterval(timer); };
  }, [id]);

  return { snapshot, mode, error };
}
