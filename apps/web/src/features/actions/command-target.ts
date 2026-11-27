import { createStore } from '@/shell/registry/store';

/** What the "record" / "selection" scoped commands act on right now. Set by useActionCommands while the scope is live. */
export type CommandTarget = { object: string; ids: string[] };

const targets = createStore<Partial<Record<'record' | 'selection', CommandTarget>>>({});

export const setCommandTarget = (scope: 'record' | 'selection', t: CommandTarget | null) =>
  targets.set((s) => {
    const n = { ...s };
    if (t) n[scope] = t;
    else delete n[scope];
    return n;
  });
export const getCommandTarget = (scope: 'record' | 'selection') => targets.get()[scope];
