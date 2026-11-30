import { ActionRegistry } from './engine/registry';
import { registerBuiltinActions } from './actions/builtin';
import type { EnginePorts } from './ports';
import { evaluateFilter } from './shared';

/** In-memory ports for tests. */
export function makeTestPorts(over: Partial<EnginePorts> = {}) {
  const store = new Map<string, Record<string, unknown>[]>();
  const sent: unknown[] = [];
  const notified: unknown[] = [];
  const clock = { t: new Date('2026-03-01T10:00:00Z'), now() { return this.t; } };
  let seq = 0;
  const counters = new Map<string, number>();
  const ports: EnginePorts = {
    records: {
      async create(o, data) { const r = { id: `r${++seq}`, ...data }; store.set(o, [...(store.get(o) ?? []), r]); return r; },
      async update(o, id, data) { const r = (store.get(o) ?? []).find((x) => x.id === id); if (!r) throw new Error('not found'); Object.assign(r, data); return r; },
      async delete(o, id) { store.set(o, (store.get(o) ?? []).filter((x) => x.id !== id)); },
      async find(o, filter, limit) { return (store.get(o) ?? []).filter((r) => evaluateFilter(filter, r)).slice(0, limit); },
      async count(o, filter) { return (await ports.records.find(o, filter, 10000)).length; },
    },
    mailer: { async send(m) { sent.push(m); return { messageId: `m${sent.length}` }; } },
    notifications: { async notify(n) { notified.push(n); } },
    http: { async request() { return { status: 200, headers: {}, body: { ok: true } }; } },
    sandbox: { async run() { return { ok: true, value: null, logs: [] }; } },
    logicFunctions: { async invoke(name, input) { return { name, input }; } },
    ai: { async runAgent() { throw new Error('AI not available'); }, async classify() { throw new Error('AI not available'); } },
    approvals: { async submit() { return { requestId: 'req1' }; } },
    clock,
    counters: { async next(key, mod) { const n = counters.get(key) ?? 0; counters.set(key, n + 1); return n % mod; } },
    ...over,
  };
  const registry = new ActionRegistry();
  registerBuiltinActions(registry);
  return { ports, registry, store, sent, notified, clock };
}
