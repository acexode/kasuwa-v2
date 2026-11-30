import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { api, getAccessToken, setAccessToken, setImpersonating } from './api';
import type { ItemResponse } from './contracts';

export type ImpersonationState = { id: string; expiresAt: string; targetName: string; adminToken: string | null };
export type StartImpersonation = { targetMemberId: string; targetName: string; reason: string; minutes?: number };

type Started = { id: string; expiresAt: string; accessToken: string };

let current: ImpersonationState | null = null;
const listeners = new Set<() => void>();
const set = (s: ImpersonationState | null) => { current = s; listeners.forEach((l) => l()); };

export const useImpersonationState = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current, () => null);

/**
 * Starts acting as another member. The API returns a real session for the target; we hold its access token in memory
 * (the refresh cookie stays the admin's, so refresh is disabled until the session ends) and drop every cached query.
 */
export async function startImpersonation(input: StartImpersonation, qc: QueryClient, reload: () => Promise<unknown>) {
  const adminToken = getAccessToken();
  const r = await api.post<ItemResponse<Started>>('/impersonation', { targetMemberId: input.targetMemberId, reason: input.reason, minutes: input.minutes });
  setAccessToken(r.data.accessToken);
  setImpersonating(true, () => void stopImpersonation(qc, reload, { remote: false }));
  set({ id: r.data.id, expiresAt: r.data.expiresAt, targetName: input.targetName, adminToken });
  qc.clear();
  await reload();
}

/** Restores the admin's session. `remote: false` skips the DELETE (the session already expired server-side). */
export async function stopImpersonation(qc: QueryClient, reload: () => Promise<unknown>, { remote = true } = {}) {
  const s = current;
  if (!s) return;
  setImpersonating(false);
  setAccessToken(s.adminToken);
  set(null);
  if (remote) { try { await api.delete(`/impersonation/${s.id}`); } catch { /* it expires on its own */ } }
  qc.clear();
  await reload();
}
