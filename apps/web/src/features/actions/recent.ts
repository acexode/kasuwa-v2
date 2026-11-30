'use client';

import { createStore } from '@/shell/registry/store';

export type RecentRecord = { object: string; id: string; label: string };

const KEY = 'kasuwa.recent-records';
const MAX = 8;

const read = (): RecentRecord[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as RecentRecord[]).filter((r) => r && typeof r.id === 'string' && typeof r.object === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
};

const store = createStore<RecentRecord[]>([]);
let loaded = false;
const ensure = () => {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  store.set(read());
};

/** Pure: put a record first, drop duplicates, cap the list. */
export const pushRecent = (list: RecentRecord[], r: RecentRecord): RecentRecord[] => [r, ...list.filter((x) => !(x.id === r.id && x.object === r.object))].slice(0, MAX);

export function addRecent(r: RecentRecord) {
  ensure();
  store.set((l) => {
    const next = pushRecent(l, r);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
    return next;
  });
}

export function useRecent(): RecentRecord[] {
  ensure();
  return store.use();
}
