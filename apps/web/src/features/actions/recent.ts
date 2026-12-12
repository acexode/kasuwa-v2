'use client';

import { getTenant } from '@/lib/api';
import { createStore } from '@/shell/registry/store';

export type RecentRecord = { object: string; id: string; label: string };

const LEGACY_KEY = 'kasuwa.recent-records';
const MAX = 8;

/** One list per workspace: record ids and names from one workspace must never show up in another. */
export const recentKey = (tenant: string | null): string => `kasuwa.recent-records:${tenant ?? '-'}`;

const read = (key: string): RecentRecord[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as RecentRecord[]).filter((r) => r && typeof r.id === 'string' && typeof r.object === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
};

const store = createStore<RecentRecord[]>([]);
let loadedFor: string | null | undefined;
const ensure = () => {
  if (typeof window === 'undefined') return;
  const tenant = getTenant();
  if (loadedFor === tenant) return;
  loadedFor = tenant;
  // The old single list mixed workspaces; it cannot be split up, so it is dropped.
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* storage blocked */ }
  store.set(read(recentKey(tenant)));
};

/** Pure: put a record first, drop duplicates, cap the list. */
export const pushRecent = (list: RecentRecord[], r: RecentRecord): RecentRecord[] => [r, ...list.filter((x) => !(x.id === r.id && x.object === r.object))].slice(0, MAX);

export function addRecent(r: RecentRecord) {
  ensure();
  store.set((l) => {
    const next = pushRecent(l, r);
    try { localStorage.setItem(recentKey(getTenant()), JSON.stringify(next)); } catch { /* storage blocked */ }
    return next;
  });
}

export function useRecent(): RecentRecord[] {
  ensure();
  return store.use();
}
