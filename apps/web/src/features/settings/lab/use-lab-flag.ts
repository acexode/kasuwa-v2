import { useEffect, useSyncExternalStore } from 'react';
import { useData } from '../security/use-s1';

type Flag = { key: string; enabled: boolean };

/** Lab switches of the current workspace, mirrored from `/workspace/lab` so non-React code (the command palette) can read them too. */
let on = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

export const isLabOn = (key: string): boolean => on.has(key);

export function setLabFlags(flags: Flag[]): void {
  on = new Set(flags.filter((f) => f.enabled).map((f) => f.key));
  version += 1;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Mounted once in the app shell: loads the switches and keeps the store (and every `useLabFlag`) current after a toggle. */
export function useLabFlagsSync(enabled: boolean): void {
  const q = useData<Flag[]>('/workspace/lab', enabled);
  useEffect(() => { if (q.data) setLabFlags(q.data); }, [q.data]);
}

/** True when the workspace turned this Lab switch on. Off until the switches have loaded. */
export function useLabFlag(key: string): boolean {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return isLabOn(key);
}
