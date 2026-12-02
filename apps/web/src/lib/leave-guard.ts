/**
 * Registry of screens with unsaved changes. A host component (see shell/leave-guard-host.tsx) reads it to
 * stop in-app navigation. Module-level on purpose: the guards come from many unrelated components.
 */
const active = new Set<symbol>();

export function registerLeaveGuard(): () => void {
  const id = Symbol('leave-guard');
  active.add(id);
  return () => { active.delete(id); };
}

export const hasLeaveGuards = () => active.size > 0;

/** True when a click on `el` would navigate inside the app (plain left click on a same-origin link). Pure for tests. */
export function isInAppNavigation(a: { href: string; target?: string; hasAttribute?: (n: string) => boolean }, e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, origin: string, current: string): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  if (a.target && a.target !== '_self') return false;
  if (a.hasAttribute?.('download')) return false;
  let u: URL;
  try { u = new URL(a.href, current); } catch { return false; }
  if (u.origin !== origin) return false;
  const cur = new URL(current);
  // Same page, only the hash differs: not a navigation.
  return !(u.pathname === cur.pathname && u.search === cur.search);
}
