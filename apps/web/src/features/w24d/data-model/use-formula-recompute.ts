import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/**
 * POST /metadata/objects/:objectId/formula/recompute -> { data: { updated: number } } (admin job, DATA_MODEL flag).
 * The route is synchronous and reports nothing while it works, so `progress` is an estimate that creeps toward 90 percent
 * until the call returns. `lastRunAt` is only what this page did; the API does not keep a last-run time.
 */
export type RecomputeState = { status: 'idle' | 'running' | 'done' | 'failed'; progress: number; updated: number | null; lastRunAt: string | null };

export function useFormulaRecompute(objectId: string) {
  const [state, setState] = useState<RecomputeState>({ status: 'idle', progress: 0, updated: null, lastRunAt: null });
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const run = async () => {
    clearInterval(timer.current);
    setState((s) => ({ ...s, status: 'running', progress: 0 }));
    timer.current = setInterval(() => setState((s) => (s.status === 'running' ? { ...s, progress: Math.min(90, s.progress + (90 - s.progress) * 0.15 + 1) } : s)), 350);
    try {
      const r = await api.post<{ data: { updated: number } }>(`/metadata/objects/${objectId}/formula/recompute`);
      clearInterval(timer.current);
      setState({ status: 'done', progress: 100, updated: r.data.updated, lastRunAt: new Date().toISOString() });
    } catch {
      clearInterval(timer.current);
      setState((s) => ({ ...s, status: 'failed', progress: 0 }));
    }
  };
  return { state, run };
}
