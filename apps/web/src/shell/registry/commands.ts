import { useEffect, useMemo } from 'react';
import { IconComponent } from '@kasuwa/ui';
import { createStore } from './store';

/**
 * COMMAND REGISTRY: everything in the command menu (Cmd/Ctrl+K) comes from here.
 *
 *   registerCommand({ id: 'person.create', label: 'Create person', scope: 'global', keywords: ['new'], run: (ctx) => ... })
 *
 * Scopes: 'global' is always listed. 'record' is listed only while a record page is mounted and has called
 * `useCommandScope('record')`; 'selection' likewise while a table has selected rows.
 * Return value of `run`: nothing, a promise, or a CommandPage (opens a nested page inside the menu).
 * Prefer `useCommands([...])` inside components (auto-unregisters); use `registerCommand` at module level in features/<x>/register.ts.
 */
export type CommandScope = 'global' | 'record' | 'selection';

export type CommandContext = {
  tenant: string | null;
  push: (href: string) => void;
  close: () => void;
  openSidePanel: (pageId: string, props?: unknown) => void;
  /** Used by `run` to open a nested page; can also be returned. */
  openPage: (page: CommandPage) => void;
};

export type Command = {
  /** Unique, dot-namespaced by feature: 'person.create'. */
  id: string;
  label: string;
  /** Extra fuzzy-search terms. */
  keywords?: string[];
  icon?: IconComponent;
  scope: CommandScope;
  /** e.g. 'mod+shift+p' or a sequence 'g p'. Also registered as a global shortcut. */
  shortcut?: string;
  /** Section heading in the menu ("Navigate", "Create"...). */
  group?: string;
  /** Permission flag needed to run it; the menu hides the command without it. */
  requires?: string;
  /** Hide the command when false. */
  when?: () => boolean;
  run: (ctx: CommandContext) => void | Promise<void> | CommandPage;
};

export type CommandPage = {
  id: string;
  title: string;
  placeholder?: string;
  /** Static list or a function of the query (async allowed) for remote-backed pages. */
  commands: Command[] | ((query: string, signal: AbortSignal) => Command[] | Promise<Command[]>);
};

const commands = createStore<ReadonlyMap<string, Command>>(new Map());
const scopes = createStore<ReadonlySet<CommandScope>>(new Set<CommandScope>(['global']));

export function registerCommand(cmd: Command): () => void {
  commands.set((m) => new Map(m).set(cmd.id, cmd));
  return () => commands.set((m) => {
    const n = new Map(m);
    if (n.get(cmd.id) === cmd) n.delete(cmd.id);
    return n;
  });
}

export const getCommands = () => [...commands.get().values()];
export const useCommandList = () => {
  const m = commands.use();
  return useMemo(() => [...m.values()], [m]);
};
export const subscribeCommands = commands.subscribe;
export const getActiveScopes = () => scopes.get();
export const useActiveScopes = () => scopes.use();

/** Component-scoped registration. Pass a stable (memoised) array. */
export function useCommands(list: Command[]) {
  useEffect(() => {
    const offs = list.map(registerCommand);
    return () => offs.forEach((o) => o());
  }, [list]);
}

/** Activate a scope while the calling component is mounted (and `active` is true). */
export function useCommandScope(scope: CommandScope, active = true) {
  useEffect(() => {
    if (!active) return;
    scopes.set((s) => new Set(s).add(scope));
    return () => scopes.set((s) => {
      const n = new Set(s);
      n.delete(scope);
      return n;
    });
  }, [scope, active]);
}

// ---- Search provider slot (S3 plugs global record search in here) ----
export type SearchResult = {
  id: string;
  label: string;
  description?: string;
  /** Right-aligned type label ("Contact"); defaults to the provider label. */
  kind?: string;
  icon?: IconComponent;
  /** Either navigate... */
  href?: string;
  /** ...or run something. */
  run?: (ctx: CommandContext) => void;
};
export type SearchProvider = {
  id: string;
  /** Heading for this provider's results. */
  label: string;
  /** Called (debounced) with queries of 2+ chars. Honour `signal`. */
  search: (query: string, opts: { signal: AbortSignal; tenant: string | null }) => Promise<SearchResult[]>;
};
const providers = createStore<ReadonlyMap<string, SearchProvider>>(new Map());
export function registerSearchProvider(p: SearchProvider): () => void {
  providers.set((m) => new Map(m).set(p.id, p));
  return () => providers.set((m) => {
    const n = new Map(m);
    n.delete(p.id);
    return n;
  });
}
export const useSearchProviders = () => {
  const m = providers.use();
  return useMemo(() => [...m.values()], [m]);
};
