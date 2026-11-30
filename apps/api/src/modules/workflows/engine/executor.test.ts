import { describe, expect, it } from 'vitest';
import { makeTestPorts } from '../test-ports';
import { newRunState, resumeRun, retryRun, runWorkflow, stopRun, type ExecDeps } from './executor';
import { workflowDefinitionSchema, validateGraph } from '../shared';

const def = (steps: unknown[], next: string[]) => workflowDefinitionSchema.parse({ trigger: { type: 'manual', nextStepIds: next }, steps });
const deps = (t: ReturnType<typeof makeTestPorts>, o: Partial<ExecDeps> = {}): ExecDeps => ({ registry: t.registry, ports: t.ports, tenantId: 't', workflowId: 'w', runId: 'r', sleep: async () => {}, ...o });

describe('executor', () => {
  it('runs a linear flow and passes outputs between steps via templates', async () => {
    const t = makeTestPorts();
    const d = def([
      { id: 'a', type: 'create_record', settings: { object: 'company', data: { name: '{{trigger.name}}' } }, nextStepIds: ['b'] },
      { id: 'b', type: 'update_record', settings: { object: 'company', id: '{{steps.a.output.id}}', data: { city: 'Lagos' } } },
    ], ['a']);
    const r = await runWorkflow(d, newRunState(d, { name: 'Acme' }), deps(t));
    expect(r.status).toBe('COMPLETED');
    expect(t.store.get('company')![0]).toMatchObject({ name: 'Acme', city: 'Lagos' });
    expect(r.state.steps.b!.status).toBe('SUCCESS');
  });

  it('if_else follows the right branch; filter halts a path', async () => {
    const t = makeTestPorts();
    const d = def([
      { id: 'c', type: 'if_else', settings: { filter: { 'trigger.amount': { gt: 100 } } }, branches: { true: ['big'], false: ['small'] } },
      { id: 'big', type: 'create_record', settings: { object: 'x', data: { v: 'big' } } },
      { id: 'small', type: 'create_record', settings: { object: 'x', data: { v: 'small' } } },
    ], ['c']);
    await runWorkflow(d, newRunState(d, { amount: 500 }), deps(t));
    expect(t.store.get('x')!.map((r) => r.v)).toEqual(['big']);
    const f = def([
      { id: 'f', type: 'filter', settings: { filter: { 'trigger.ok': { eq: true } } }, nextStepIds: ['n'] },
      { id: 'n', type: 'create_record', settings: { object: 'y', data: {} } },
    ], ['f']);
    const r = await runWorkflow(f, newRunState(f, { ok: false }), deps(t));
    expect(r.status).toBe('COMPLETED');
    expect(t.store.get('y')).toBeUndefined();
  });

  it('iterator runs the body per item, exposes iterator.item, runs next after', async () => {
    const t = makeTestPorts();
    const d = def([
      { id: 'it', type: 'iterator', settings: { items: '{{trigger.ids}}' }, body: ['mk'], nextStepIds: ['done'] },
      { id: 'mk', type: 'create_record', settings: { object: 'task', data: { n: '{{iterator.item}}', i: '{{iterator.index}}' } } },
      { id: 'done', type: 'send_email', settings: { to: 'a@b.c', subject: 'finished' } },
    ], ['it']);
    const r = await runWorkflow(d, newRunState(d, { ids: [10, 20, 30] }), deps(t));
    expect(r.status).toBe('COMPLETED');
    expect(t.store.get('task')!.map((x) => x.n)).toEqual([10, 20, 30]);
    expect(r.state.steps.it!.output).toEqual({ count: 3 });
    expect(t.sent).toHaveLength(1);
  });

  it('iterator rejects more than 10k items', async () => {
    const t = makeTestPorts();
    const d = def([{ id: 'it', type: 'iterator', settings: { items: '{{trigger.ids}}' }, body: [] }], ['it']);
    const r = await runWorkflow(d, newRunState(d, { ids: new Array(10_001).fill(1) }), deps(t));
    expect(r.status).toBe('FAILED');
  });

  it('retries a step with backoff then succeeds; continueOnFailure proceeds', async () => {
    const t = makeTestPorts();
    let calls = 0;
    t.ports.http.request = async () => { calls++; if (calls < 3) throw new Error('boom'); return { status: 200, headers: {}, body: 1 }; };
    const d = def([{ id: 'h', type: 'http_request', settings: { url: 'https://example.com' }, retries: 3 }], ['h']);
    const r = await runWorkflow(d, newRunState(d, {}), deps(t));
    expect(r.status).toBe('COMPLETED');
    expect(r.state.steps.h!.attempts).toBe(3);

    const d2 = def([
      { id: 'h', type: 'http_request', settings: { url: 'https://example.com/{{trigger.x}}' }, continueOnFailure: true, nextStepIds: ['n'] },
      { id: 'n', type: 'create_record', settings: { object: 'z', data: {} } },
    ], ['h']);
    t.ports.http.request = async () => { throw new Error('down'); };
    const r2 = await runWorkflow(d2, newRunState(d2, { x: 1 }), deps(t));
    expect(r2.status).toBe('COMPLETED');
    expect(r2.state.steps.h!.status).toBe('FAILED');
    expect(t.store.get('z')).toHaveLength(1);
  });

  it('fails the run when a step fails and retryRun resumes from it', async () => {
    const t = makeTestPorts();
    let fail = true;
    t.ports.mailer.send = async () => { if (fail) throw new Error('smtp'); return { messageId: 'ok' }; };
    const d = def([
      { id: 'e', type: 'send_email', settings: { to: 'a@b.c', subject: 's' }, nextStepIds: ['n'] },
      { id: 'n', type: 'create_record', settings: { object: 'after', data: {} } },
    ], ['e']);
    const r = await runWorkflow(d, newRunState(d, {}), deps(t));
    expect(r.status).toBe('FAILED');
    fail = false;
    const r2 = await retryRun(d, r.state, deps(t));
    expect(r2.status).toBe('COMPLETED');
    expect(t.store.get('after')).toHaveLength(1);
  });

  it('delay waits and resumes; delay in the past completes immediately', async () => {
    const t = makeTestPorts();
    const d = def([
      { id: 'w', type: 'delay', settings: { durationMs: 60_000 }, nextStepIds: ['n'] },
      { id: 'n', type: 'create_record', settings: { object: 'after', data: {} } },
    ], ['w']);
    const r = await runWorkflow(d, newRunState(d, {}), deps(t));
    expect(r.status).toBe('WAITING');
    expect(r.state.steps.w!.wait).toMatchObject({ kind: 'delay', until: '2026-03-01T10:01:00.000Z' });
    const r2 = await resumeRun(d, r.state, 'w', null, deps(t));
    expect(r2.status).toBe('COMPLETED');
    const d2 = def([{ id: 'w', type: 'delay', settings: { until: '2020-01-01T00:00:00Z' } }], ['w']);
    expect((await runWorkflow(d2, newRunState(d2, {}), deps(t))).status).toBe('COMPLETED');
  });

  it('wait_for_event (with timeout), form and approval pause and resume with the payload', async () => {
    const t = makeTestPorts();
    const d = def([
      { id: 'ev', type: 'wait_for_event', settings: { event: 'email.received', timeoutMs: 1000, match: { recordId: 'x' } }, nextStepIds: ['fm'] },
      { id: 'fm', type: 'form', settings: { fields: [{ name: 'reason' }] }, nextStepIds: ['ap'] },
      { id: 'ap', type: 'approval', settings: { object: 'opportunity', recordId: 'o1', processId: 'p1' }, nextStepIds: ['n'] },
      { id: 'n', type: 'create_record', settings: { object: 'out', data: { reason: '{{steps.fm.output.reason}}', decision: '{{steps.ap.output.decision}}', timedOut: '{{steps.ev.output.timedOut}}' } } },
    ], ['ev']);
    let r = await runWorkflow(d, newRunState(d, {}), deps(t));
    expect(r.state.steps.ev!.wait).toMatchObject({ kind: 'event', until: '2026-03-01T10:00:01.000Z' });
    r = await resumeRun(d, r.state, 'ev', { timedOut: true }, deps(t));
    expect(r.status).toBe('WAITING');
    expect(r.state.steps.fm!.wait!.kind).toBe('form');
    r = await resumeRun(d, r.state, 'fm', { reason: 'ok' }, deps(t));
    expect(r.state.steps.ap!.wait).toMatchObject({ kind: 'approval', match: { requestId: 'req1' } });
    r = await resumeRun(d, r.state, 'ap', { decision: 'approved' }, deps(t));
    expect(r.status).toBe('COMPLETED');
    expect(t.store.get('out')![0]).toMatchObject({ reason: 'ok', decision: 'approved', timedOut: true });
  });

  it('yields after the slice so the worker can re-enqueue, then finishes', async () => {
    const t = makeTestPorts();
    const steps = [0, 1, 2, 3, 4].map((i) => ({ id: `s${i}`, type: 'create_record', settings: { object: 'q', data: { i } }, nextStepIds: i < 4 ? [`s${i + 1}`] : [] }));
    const d = def(steps, ['s0']);
    let r = await runWorkflow(d, newRunState(d, {}), deps(t, { slice: 2 }));
    expect(r).toMatchObject({ status: 'RUNNING', yielded: true });
    r = await runWorkflow(d, r.state, deps(t, { slice: 10 }));
    expect(r.status).toBe('COMPLETED');
    expect(t.store.get('q')).toHaveLength(5);
  });

  it('stop halts a run (isStopped) and marks waiting steps stopped', async () => {
    const t = makeTestPorts();
    const d = def([{ id: 'w', type: 'delay', settings: { durationMs: 5000 } }], ['w']);
    const r = await runWorkflow(d, newRunState(d, {}), deps(t));
    const s = await stopRun(r.state);
    expect(s.status).toBe('STOPPED');
    expect(s.state.steps.w!.status).toBe('STOPPED');
    const d2 = def([{ id: 'a', type: 'create_record', settings: { object: 'n', data: {} } }], ['a']);
    expect((await runWorkflow(d2, newRunState(d2, {}), deps(t, { isStopped: async () => true }))).status).toBe('STOPPED');
  });

  it('persists after each step', async () => {
    const t = makeTestPorts();
    const seen: string[] = [];
    const d = def([{ id: 'a', type: 'create_record', settings: { object: 'n', data: {} }, nextStepIds: ['b'] }, { id: 'b', type: 'create_record', settings: { object: 'n', data: {} } }], ['a']);
    await runWorkflow(d, newRunState(d, {}), deps(t, { persist: async (_s, st) => { seen.push(st); } }));
    expect(seen).toEqual(['RUNNING', 'RUNNING', 'COMPLETED']);
  });

  it('validates the graph: unknown refs, cycles, unreachable steps', () => {
    expect(validateGraph(def([{ id: 'a', type: 'delay', nextStepIds: ['zz'] }], ['a']))).toContain('a -> unknown step zz');
    expect(validateGraph(def([{ id: 'a', type: 'delay', nextStepIds: ['b'] }, { id: 'b', type: 'delay', nextStepIds: ['a'] }], ['a'])).some((e) => e.startsWith('cycle'))).toBe(true);
    expect(validateGraph(def([{ id: 'a', type: 'delay' }, { id: 'b', type: 'delay' }], ['a']))).toContain('unreachable step b');
  });
});
