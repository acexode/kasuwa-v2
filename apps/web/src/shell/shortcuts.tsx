'use client';

import { useEffect, useRef } from 'react';
import { getActiveScopes, getCommands, type CommandScope } from './registry/commands';
import { createStore } from './registry/store';

/**
 * SHORTCUT SYSTEM.
 *
 *   useShortcut('mod+shift+n', () => createPerson(), { description: 'New person', scope: 'global' })
 *   useShortcut('g p', () => router.push(...), { description: 'Go to people' })   // sequence: press g, then p (1.2s window)
 *
 * Combo syntax: modifiers `mod` (Cmd on macOS, Ctrl elsewhere), `ctrl`, `alt`, `shift` joined by '+', then a key
 * ('k', 'enter', 'escape', '/', '?'). Shortcuts without a modifier are ignored while typing in inputs unless `allowInInput`.
 * Commands with `shortcut` are matched by the same listener and appear in the "?" help overlay automatically.
 */
export type ShortcutOptions = {
  description: string;
  scope?: CommandScope;
  enabled?: boolean;
  allowInInput?: boolean;
  /** preventDefault on match (default true). */
  preventDefault?: boolean;
};

type Entry = { id: number; combo: string; handler: (e: KeyboardEvent) => void } & Required<Pick<ShortcutOptions, 'description' | 'scope'>> &
  Pick<ShortcutOptions, 'allowInInput' | 'preventDefault'>;

const entries = createStore<readonly Entry[]>([]);
let seq = 0;

export function registerShortcut(combo: string, handler: (e: KeyboardEvent) => void, o: ShortcutOptions): () => void {
  const entry: Entry = { id: ++seq, combo, handler, description: o.description, scope: o.scope ?? 'global', allowInInput: o.allowInInput, preventDefault: o.preventDefault };
  entries.set((l) => [...l, entry]);
  return () => entries.set((l) => l.filter((e) => e !== entry));
}

export function useShortcut(combo: string, handler: (e: KeyboardEvent) => void, o: ShortcutOptions) {
  const h = useRef(handler);
  h.current = handler;
  const { enabled = true, description, scope, allowInInput, preventDefault } = o;
  useEffect(() => {
    if (!enabled) return;
    return registerShortcut(combo, (e) => h.current(e), { description, scope, allowInInput, preventDefault });
  }, [combo, enabled, description, scope, allowInInput, preventDefault]);
}

export type ShortcutInfo = { combo: string; description: string; scope: CommandScope };

/** Everything currently bound (hooks + commands), for the help overlay. */
export function listShortcuts(): ShortcutInfo[] {
  const fromHooks = entries.get().map((e) => ({ combo: e.combo, description: e.description, scope: e.scope }));
  const fromCmds = getCommands().filter((c) => c.shortcut).map((c) => ({ combo: c.shortcut!, description: c.label, scope: c.scope }));
  return [...fromHooks, ...fromCmds];
}
export const useShortcutEntries = () => entries.use();

/** Normalise a KeyboardEvent to 'mod+shift+k' form (shift omitted for symbol keys like '?'). */
export function eventToCombo(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): string {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase().replace('arrow', '');
  const mods: string[] = [];
  if (e.metaKey || e.ctrlKey) mods.push('mod');
  if (e.altKey) mods.push('alt');
  const symbol = e.key.length === 1 && !/[a-z0-9]/i.test(e.key);
  if (e.shiftKey && !symbol) mods.push('shift');
  return [...mods, key === ' ' ? 'space' : key].join('+');
}

const norm = (combo: string) => {
  const parts = combo.toLowerCase().split('+');
  const key = parts.pop()!;
  return [...['mod', 'alt', 'shift'].filter((m) => parts.includes(m) || (m === 'mod' && (parts.includes('ctrl') || parts.includes('cmd')))), key].join('+');
};

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.getAttribute('role') === 'combobox';
};

/** Mount once (the app shell does). Single global listener; supports 2-key sequences. */
export function ShortcutHost() {
  useEffect(() => {
    let pending: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Meta' || e.key === 'Alt') return;
      const combo = eventToCombo(e);
      const hasMod = combo.includes('mod') || combo.includes('alt');
      const typing = isTyping(e.target);
      // App preferences > Keyboard shortcuts off: only shortcuts with Cmd/Ctrl/Alt keep working.
      if (!hasMod && document.documentElement.dataset.keyboardShortcuts === 'false') return;
      const scopes = getActiveScopes();

      const candidates: { combo: string; allowInInput?: boolean; preventDefault?: boolean; fire: (e: KeyboardEvent) => void }[] = [
        ...entries.get().filter((x) => scopes.has(x.scope)).map((x) => ({ combo: norm(x.combo), allowInInput: x.allowInInput, preventDefault: x.preventDefault, fire: x.handler })),
        ...getCommands()
          .filter((c) => c.shortcut && scopes.has(c.scope) && (c.when?.() ?? true))
          .map((c) => ({ combo: norm(c.shortcut!), fire: () => void window.dispatchEvent(new CustomEvent('kasuwa:run-command', { detail: c.id })) })),
      ];

      const tryFire = (target: string) => {
        const hit = candidates.find((c) => c.combo === target && (!typing || hasMod || c.allowInInput));
        if (!hit) return false;
        if (hit.preventDefault !== false) e.preventDefault();
        hit.fire(e);
        return true;
      };

      if (pending) {
        const seq = `${pending} ${combo}`;
        pending = null;
        clearTimeout(timer);
        if (tryFire(seq)) return;
      }
      if (tryFire(combo)) return;
      // Start a sequence only if some registered sequence begins with this key.
      if (!typing && !hasMod && candidates.some((c) => c.combo.startsWith(`${combo} `))) {
        pending = combo;
        timer = setTimeout(() => (pending = null), 1200);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}
