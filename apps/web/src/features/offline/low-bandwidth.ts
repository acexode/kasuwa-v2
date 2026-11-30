import { useSyncExternalStore } from 'react';

const KEY = 'kasuwa.lowBandwidth';
const EVENT = 'kasuwa:low-bandwidth';
const STYLE_ID = 'kasuwa-low-bandwidth-style';

/** Hide decorative images and avatars; anything that carries meaning opts out with `data-essential`. */
const CSS = 'html[data-low-bandwidth="on"] img:not([data-essential]),html[data-low-bandwidth="on"] video:not([data-essential]){display:none!important}';

type Stored = 'on' | 'off' | null;
const read = (): Stored => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
};

/** The browser's own hints: Save-Data header setting or a 2G-class connection. */
type NetInfo = { connection?: { saveData?: boolean; effectiveType?: string } };
export function connectionSuggestsLowBandwidth(nav: NetInfo = typeof navigator === 'undefined' ? {} : (navigator as unknown as NetInfo)): boolean {
  const c = nav.connection;
  return !!c && (c.saveData === true || c.effectiveType === 'slow-2g' || c.effectiveType === '2g');
}

/** Explicit user choice wins; with none, follow the browser's hint. */
export const isLowBandwidth = (): boolean => (read() ?? (connectionSuggestsLowBandwidth() ? 'on' : 'off')) === 'on';

export function applyLowBandwidth(on = isLowBandwidth()): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.lowBandwidth = on ? 'on' : 'off';
  if (on && !document.getElementById(STYLE_ID)) {
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.appendChild(s);
  }
}

export function setLowBandwidth(on: boolean | null): void {
  try {
    if (on === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* storage blocked: the setting lasts for this page view only */
  }
  applyLowBandwidth(on ?? isLowBandwidth());
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb); };
};

export const useLowBandwidth = (): boolean => useSyncExternalStore(subscribe, isLowBandwidth, () => false);

/** Polling stretches 4x in low-bandwidth mode. Pass the result to a `refetchInterval`. */
export const pollInterval = (baseMs: number, low: boolean): number => (low ? baseMs * 4 : baseMs);
