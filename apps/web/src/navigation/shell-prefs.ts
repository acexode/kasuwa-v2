'use client';

import { createStore } from '@/shell/registry/store';

/**
 * Per-person, per-device shell state: rail width, which hubs are folded, current programme, agent state.
 * Kept in localStorage only (the app has no server-side home for these yet); every access is guarded because
 * storage can be blocked.
 */
const read = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
};

/* ---- rail width: undefined means "never chosen", so the viewport decides (collapsed below 1280px) ---- */
const RAIL_KEY = 'kasuwa.rail.collapsed';
const rail = createStore<boolean | null>(null);
let railLoaded = false;
export function loadRail() {
  if (railLoaded) return;
  railLoaded = true;
  rail.set(read<boolean | null>(RAIL_KEY, null));
  // Older builds stored a string.
  if (read<boolean | null>(RAIL_KEY, null) === null) {
    try { const old = localStorage.getItem('kasuwa.sidebar'); if (old) rail.set(old === 'collapsed'); } catch { /* storage blocked */ }
  }
}
export const useRailChoice = () => rail.use();
export const setRailCollapsed = (v: boolean) => { rail.set(v); write(RAIL_KEY, v); };
export const getRailChoice = () => rail.get();

/** Rail starts collapsed under 1280px unless the person chose otherwise. */
export const resolveRailCollapsed = (choice: boolean | null, viewportWidth: number, threePane = false) => choice ?? (threePane || viewportWidth < 1280);

/** Pages laid out in three panes (conversations) start with the icon rail so the panes get the room. */
export const isThreePanePath = (pathname: string | null) => /^\/[^/]+\/inbox(\/|$)/.test(pathname ?? '');

/* ---- folded hubs ---- */
const HUBS_KEY = 'kasuwa.rail.folded';
// null until the person folds something: the rail then folds every hub but the current one (ai-sitemap, 014).
const folded = createStore<readonly string[] | null>(null);
let hubsLoaded = false;
export function loadFolded() {
  if (hubsLoaded) return;
  hubsLoaded = true;
  folded.set(read<string[] | null>(HUBS_KEY, null));
}
export const useFoldedHubs = (defaultFolded: readonly string[] = []): readonly string[] => folded.use() ?? defaultFolded;
export function toggleHubFolded(id: string, defaultFolded: readonly string[] = []) {
  folded.set((stored) => {
    const cur = stored ?? defaultFolded;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    write(HUBS_KEY, next);
    return next;
  });
}

/* ---- current programme (display and switch intent; the API scopes data by programme membership) ---- */
export type ProgrammeChoice = { id: string; name: string } | null;
const progKey = (tenant: string) => `kasuwa.programme.${tenant}`;
const programme = createStore<Record<string, string | undefined>>({});
export const useProgrammeChoice = (tenant: string) => programme.use()[tenant] ?? read<string | undefined>(progKey(tenant), undefined);
export function chooseProgramme(tenant: string, id: string) {
  programme.set((cur) => ({ ...cur, [tenant]: id }));
  write(progKey(tenant), id);
}

/* ---- agent state ---- */
export type AgentState = 'available' | 'wrap' | 'break' | 'offline';
const stateKey = (tenant: string) => `kasuwa.agentState.${tenant}`;
type StateRecord = { state: AgentState; since: number; reason?: string };
const agent = createStore<Record<string, StateRecord | undefined>>({});
export function useAgentState(tenant: string): StateRecord {
  const mem = agent.use()[tenant];
  return mem ?? read<StateRecord>(stateKey(tenant), { state: 'offline', since: Date.now() });
}
export function setAgentState(tenant: string, state: AgentState, reason?: string) {
  const rec: StateRecord = { state, since: Date.now(), ...(reason ? { reason } : {}) };
  agent.set((cur) => ({ ...cur, [tenant]: rec }));
  write(stateKey(tenant), rec);
}

/* ---- first-time tip ---- */
const TIP_KEY = 'kasuwa.tip.shortcuts';
export const tipDismissed = () => read<string | null>(TIP_KEY, null) !== null;
export const dismissTip = (mode: 'once' | 'never') => write(TIP_KEY, mode);
export const tipsDisabled = () => read<string | null>(TIP_KEY, null) === 'never';

/* ---- recent commands (command menu, "Recent") ---- */
export type RecentEntry = { key: string; label: string; description?: string; kind: string; href?: string };
const RECENT_KEY = 'kasuwa.recent';
export const getRecent = (tenant: string): RecentEntry[] => read<Record<string, RecentEntry[]>>(RECENT_KEY, {})[tenant] ?? [];
export function pushRecent(tenant: string, e: RecentEntry) {
  const all = read<Record<string, RecentEntry[]>>(RECENT_KEY, {});
  all[tenant] = [e, ...(all[tenant] ?? []).filter((x) => x.key !== e.key)].slice(0, 5);
  write(RECENT_KEY, all);
}

/** "Reset to my role's layout": forget this person's folded hubs and rail width. */
export function resetRailLayout() {
  folded.set(null);
  try { localStorage.removeItem(HUBS_KEY); } catch { /* storage blocked */ }
  rail.set(null);
  try { localStorage.removeItem(RAIL_KEY); } catch { /* storage blocked */ }
}
