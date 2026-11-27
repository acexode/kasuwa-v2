import { evaluateFilter, type Filter } from '../shared';
import type { ActionHandler, ActionRegistry } from '../engine/registry';

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`${name} is required`);
  return v;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const idOf = (r: Record<string, unknown>): string => String(r.id);

export const recordActions: ActionHandler[] = [
  {
    type: 'create_record',
    async run(s, { ports }) {
      const rec = await ports.records.create(str(s.object, 'object'), obj(s.data));
      return { kind: 'ok', output: { record: rec, id: idOf(rec) } };
    },
  },
  {
    type: 'update_record',
    async run(s, { ports }) {
      const rec = await ports.records.update(str(s.object, 'object'), str(s.id, 'id'), obj(s.data));
      return { kind: 'ok', output: { record: rec, id: idOf(rec) } };
    },
  },
  {
    type: 'delete_record',
    async run(s, { ports }) {
      await ports.records.delete(str(s.object, 'object'), str(s.id, 'id'), s.hard === true);
      return { kind: 'ok', output: { id: s.id } };
    },
  },
  {
    type: 'upsert_record',
    async run(s, { ports }) {
      const object = str(s.object, 'object');
      const [existing] = await ports.records.find(object, s.match as Filter | undefined, 1);
      if (existing) {
        const rec = await ports.records.update(object, idOf(existing), obj(s.data));
        return { kind: 'ok', output: { record: rec, id: idOf(rec), created: false } };
      }
      const rec = await ports.records.create(object, obj(s.data));
      return { kind: 'ok', output: { record: rec, id: idOf(rec), created: true } };
    },
  },
  {
    type: 'find_records',
    async run(s, { ports }) {
      const records = await ports.records.find(str(s.object, 'object'), s.filter as Filter | undefined, Math.min(num(s.limit, 50), 200));
      return { kind: 'ok', output: { records, count: records.length, first: records[0] ?? null } };
    },
  },
  {
    // Assignment helper: random, round-robin, or fewest-open-records among candidates.
    type: 'pick_record',
    async run(s, { ports, workflowId, step }) {
      const object = str(s.object, 'object');
      const candidates = await ports.records.find(object, s.filter as Filter | undefined, 200);
      if (!candidates.length) return { kind: 'ok', output: { record: null, id: null } };
      const strategy = s.strategy ?? 'random';
      let picked: Record<string, unknown>;
      if (strategy === 'round_robin') {
        const sorted = [...candidates].sort((a, b) => idOf(a).localeCompare(idOf(b)));
        const i = await ports.counters.next(`pick:${workflowId}:${step.id}`, sorted.length);
        picked = sorted[i]!;
      } else if (strategy === 'load_balanced') {
        const loadObject = str(s.loadObject, 'loadObject');
        const loadField = str(s.loadField, 'loadField');
        let best: { rec: Record<string, unknown>; n: number } | null = null;
        for (const c of candidates) {
          const n = await ports.records.count(loadObject, { and: [{ [loadField]: { eq: idOf(c) } }, ...(s.loadFilter ? [s.loadFilter as Filter] : [])] });
          if (!best || n < best.n) best = { rec: c, n };
        }
        picked = best!.rec;
      } else {
        picked = candidates[Math.floor(Math.random() * candidates.length)]!;
      }
      return { kind: 'ok', output: { record: picked, id: idOf(picked) } };
    },
  },
];

export const messagingActions: ActionHandler[] = [
  {
    type: 'send_email',
    async run(s, { ports }) {
      const to = (Array.isArray(s.to) ? s.to : [s.to]).filter((x): x is string => typeof x === 'string' && x.length > 0);
      if (!to.length) throw new Error('to is required');
      const r = await ports.mailer.send({ to, subject: str(s.subject, 'subject'), body: String(s.body ?? ''), from: typeof s.from === 'string' ? s.from : undefined });
      return { kind: 'ok', output: r };
    },
  },
  {
    type: 'create_task',
    async run(s, { ports }) {
      // Unset optional fields must be left out (an explicit undefined fails record validation).
      const data = Object.fromEntries(Object.entries({ title: str(s.title, 'title'), body: s.body, dueAt: s.dueAt, assigneeId: s.assigneeId, ...obj(s.extra) }).filter(([, v]) => v !== undefined));
      const rec = await ports.records.create('task', data);
      return { kind: 'ok', output: { record: rec, id: idOf(rec) } };
    },
  },
  {
    type: 'notify_member',
    async run(s, { ports }) {
      await ports.notifications.notify({ memberId: str(s.memberId, 'memberId'), title: str(s.title, 'title'), body: typeof s.body === 'string' ? s.body : undefined, link: typeof s.link === 'string' ? s.link : undefined });
      return { kind: 'ok', output: { notified: true } };
    },
  },
];

const BLOCKED_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?$|172\.(1[6-9]|2\d|3[01])\.)/;

export const integrationActions: ActionHandler[] = [
  {
    type: 'http_request',
    async run(s, { ports }) {
      const url = new URL(str(s.url, 'url'));
      if (!/^https?:$/.test(url.protocol)) throw new Error('only http(s) urls are allowed');
      if (BLOCKED_HOST.test(url.hostname)) throw new Error('requests to private addresses are blocked');
      const res = await ports.http.request({
        method: String(s.method ?? 'GET').toUpperCase(),
        url: url.toString(),
        headers: obj(s.headers) as Record<string, string>,
        body: s.body,
        timeoutMs: Math.min(num(s.timeoutMs, 10_000), 30_000),
      });
      if (res.status >= 400 && s.failOnError !== false) throw new Error(`http ${res.status}`);
      return { kind: 'ok', output: res };
    },
  },
  {
    type: 'code',
    async run(s, { ports, scope }) {
      const r = await ports.sandbox.run({ code: str(s.code, 'code'), input: s.input ?? scope, limits: { timeoutMs: Math.min(num(s.timeoutMs, 5000), 30_000), memoryMb: 64 } });
      if (!r.ok) throw new Error(r.error);
      return { kind: 'ok', output: r.value, logs: r.logs };
    },
  },
  {
    type: 'call_logic_function',
    async run(s, { ports }) {
      return { kind: 'ok', output: await ports.logicFunctions.invoke(str(s.name, 'name'), s.input) };
    },
  },
  {
    type: 'ai_agent',
    async run(s, { ports, scope }) {
      return { kind: 'ok', output: await ports.ai.runAgent({ prompt: typeof s.prompt === 'string' ? s.prompt : '', context: scope, agentId: typeof s.agentId === 'string' ? s.agentId : undefined }) };
    },
  },
  {
    type: 'ai_classify',
    async run(s, { ports }) {
      return { kind: 'ok', output: await ports.ai.classify({ text: str(s.text, 'text'), labels: (s.labels as string[]) ?? [] }) };
    },
  },
];

export const flowActions: ActionHandler[] = [
  {
    // Filter conditions use the Filter DSL against the run scope, e.g. { "trigger.record.amount": { "gt": 100 } }.
    type: 'filter',
    async run(s, { scope, ports }) {
      const ok = evaluateFilter(s.filter as Filter | undefined, scope, ports.clock.now());
      return ok ? { kind: 'ok', output: { matched: true } } : { kind: 'halt', output: { matched: false } };
    },
  },
  {
    type: 'if_else',
    async run(s, { scope, ports }) {
      const ok = evaluateFilter(s.filter as Filter | undefined, scope, ports.clock.now());
      return { kind: 'branch', branch: ok ? 'true' : 'false', output: { branch: ok ? 'true' : 'false' } };
    },
  },
  {
    type: 'iterator',
    async run(s) {
      if (!Array.isArray(s.items)) throw new Error('items must resolve to an array');
      return { kind: 'iterate', items: s.items };
    },
  },
  {
    type: 'delay',
    async run(s, { ports }) {
      const now = ports.clock.now().getTime();
      let until: number;
      if (typeof s.until === 'string') until = new Date(s.until).getTime();
      else until = now + num(s.durationMs, 0);
      if (!Number.isFinite(until)) throw new Error('invalid delay');
      // A delay already in the past completes immediately.
      if (until <= now) return { kind: 'ok', output: { waitedMs: 0 } };
      return { kind: 'wait', wait: { kind: 'delay', until: new Date(until).toISOString() } };
    },
    async resume() {
      return { kind: 'ok', output: { resumed: true } };
    },
  },
  {
    type: 'wait_for_event',
    async run(s, { ports }) {
      const timeoutMs = typeof s.timeoutMs === 'number' ? s.timeoutMs : undefined;
      return {
        kind: 'wait',
        wait: {
          kind: 'event',
          event: str(s.event, 'event'),
          match: obj(s.match),
          until: timeoutMs ? new Date(ports.clock.now().getTime() + timeoutMs).toISOString() : undefined,
        },
      };
    },
  },
  {
    type: 'form',
    async run(s) {
      return { kind: 'wait', wait: { kind: 'form' }, output: { fields: s.fields ?? [] } };
    },
  },
  {
    type: 'approval',
    async run(s, { ports, runId, step }) {
      const { requestId } = await ports.approvals.submit({ object: str(s.object, 'object'), recordId: str(s.recordId, 'recordId'), processId: str(s.processId, 'processId'), runId, stepId: step.id });
      return { kind: 'wait', wait: { kind: 'approval', match: { requestId } }, output: { requestId } };
    },
  },
];

export function registerBuiltinActions(registry: ActionRegistry): void {
  for (const h of [...recordActions, ...messagingActions, ...integrationActions, ...flowActions]) registry.register(h);
}
