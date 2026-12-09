import { useEffect, useRef, useState } from 'react';
import { getSampleMode } from '../sample';
import { SAMPLE_LAST_RUN_AT, SAMPLE_RECOMPUTE } from './formula-recompute.fixtures';

/**
 * Mirrors POST /metadata/objects/:objectId/formula/recompute -> { data: { updated: number } } (admin job, DATA_MODEL flag).
 * The route is synchronous, so `progress` is an estimate that the screen shows until the call returns.
 */
export type RecomputeState = { status: 'idle' | 'running' | 'done' | 'failed'; progress: number; updated: number | null; lastRunAt: string | null };

// The object id is unused until phase 2 calls POST metadata/objects/:objectId/formula/recompute.
export function useFormulaRecompute(objectId: string) {
  void objectId;
  const [state, setState] = useState<RecomputeState>({ status: 'idle', progress: 0, updated: null, lastRunAt: getSampleMode() === 'empty' ? null : SAMPLE_LAST_RUN_AT });
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const run = () => {
    clearInterval(timer.current);
    setState((s) => ({ ...s, status: 'running', progress: 0 }));
    const step = process.env.NODE_ENV === 'test' ? 100 : 12;
    timer.current = setInterval(() => {
      setState((s) => {
        const next = Math.min(100, s.progress + step);
        if (next < 100) return { ...s, progress: next };
        clearInterval(timer.current);
        return getSampleMode() === 'error' ? { ...s, status: 'failed', progress: 0 } : { status: 'done', progress: 100, updated: SAMPLE_RECOMPUTE.updated, lastRunAt: new Date().toISOString() };
      });
    }, 350);
  };
  return { state, run };
}
