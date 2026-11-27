import { describe, expect, it } from 'vitest';
import { makeTestPorts } from '../test-ports';
import { newRunState, runWorkflow } from '../engine/executor';
import { workflowDefinitionSchema } from '../shared';

async function runOne(t: ReturnType<typeof makeTestPorts>, type: string, settings: Record<string, unknown>, trigger: unknown = {}) {
  const d = workflowDefinitionSchema.parse({ trigger: { type: 'manual', nextStepIds: ['s'] }, steps: [{ id: 's', type, settings }] });
  const r = await runWorkflow(d, newRunState(d, trigger), { registry: t.registry, ports: t.ports, tenantId: 't', workflowId: 'w', runId: 'r', sleep: async () => {} });
  return { r, out: r.state.steps.s!.output as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any -- test output is dynamic
}

describe('record actions', () => {
  it('create/update/delete/find/upsert', async () => {
    const t = makeTestPorts();
    const c = await runOne(t, 'create_record', { object: 'person', data: { email: 'a@x.com' } });
    const id = c.out.id;
    await runOne(t, 'update_record', { object: 'person', id, data: { city: 'Kano' } });
    expect(t.store.get('person')![0]).toMatchObject({ city: 'Kano' });
    expect((await runOne(t, 'find_records', { object: 'person', filter: { city: { eq: 'Kano' } } })).out.count).toBe(1);
    const up1 = await runOne(t, 'upsert_record', { object: 'person', match: { email: { eq: 'a@x.com' } }, data: { city: 'Abuja' } });
    expect(up1.out.created).toBe(false);
    const up2 = await runOne(t, 'upsert_record', { object: 'person', match: { email: { eq: 'b@x.com' } }, data: { email: 'b@x.com' } });
    expect(up2.out.created).toBe(true);
    await runOne(t, 'delete_record', { object: 'person', id });
    expect(t.store.get('person')).toHaveLength(1);
  });

  it('pick_record: round robin cycles, load balanced picks the least loaded', async () => {
    const t = makeTestPorts();
    for (const id of ['u1', 'u2', 'u3']) t.store.set('member', [...(t.store.get('member') ?? []), { id }]);
    const picks: string[] = [];
    for (let i = 0; i < 4; i++) picks.push((await runOne(t, 'pick_record', { object: 'member', strategy: 'round_robin' })).out.id);
    expect(picks).toEqual(['u1', 'u2', 'u3', 'u1']);
    t.store.set('lead', [{ id: 'l1', owner: 'u1' }, { id: 'l2', owner: 'u1' }, { id: 'l3', owner: 'u2' }]);
    const lb = await runOne(t, 'pick_record', { object: 'member', strategy: 'load_balanced', loadObject: 'lead', loadField: 'owner' });
    expect(lb.out.id).toBe('u3');
    expect((await runOne(t, 'pick_record', { object: 'member', strategy: 'random' })).out.id).toMatch(/^u[123]$/);
  });
});

describe('messaging and integration actions', () => {
  it('send_email, create_task, notify_member', async () => {
    const t = makeTestPorts();
    await runOne(t, 'send_email', { to: ['a@b.c'], subject: 'Hi {{trigger.name}}' }, { name: 'Ada' });
    expect(t.sent[0]).toMatchObject({ subject: 'Hi Ada' });
    await runOne(t, 'create_task', { title: 'Call', assigneeId: 'u1' });
    expect(t.store.get('task')![0]).toMatchObject({ title: 'Call' });
    await runOne(t, 'notify_member', { memberId: 'm1', title: 'Deal won' });
    expect(t.notified).toHaveLength(1);
  });

  it('http_request blocks private hosts and fails on 4xx/5xx', async () => {
    const t = makeTestPorts();
    expect((await runOne(t, 'http_request', { url: 'http://127.0.0.1/admin' })).r.status).toBe('FAILED');
    expect((await runOne(t, 'http_request', { url: 'http://169.254.169.254/' })).r.status).toBe('FAILED');
    expect((await runOne(t, 'http_request', { url: 'https://api.example.com/x', method: 'post', body: { a: 1 } })).r.status).toBe('COMPLETED');
    t.ports.http.request = async () => ({ status: 500, headers: {}, body: null });
    expect((await runOne(t, 'http_request', { url: 'https://api.example.com/x' })).r.status).toBe('FAILED');
  });

  it('code, call_logic_function and AI stubs', async () => {
    const t = makeTestPorts();
    t.ports.sandbox.run = async (i) => ({ ok: true, value: { got: i.input }, logs: ['hi'] });
    const c = await runOne(t, 'code', { code: 'return 1', input: { a: 1 } });
    expect(c.out).toEqual({ got: { a: 1 } });
    expect(c.r.state.steps.s!.logs).toContain('hi');
    expect((await runOne(t, 'call_logic_function', { name: 'fn', input: 5 })).out).toEqual({ name: 'fn', input: 5 });
    expect((await runOne(t, 'ai_agent', { prompt: 'x' })).r.status).toBe('FAILED');
    expect((await runOne(t, 'ai_classify', { text: 'x', labels: ['a'] })).r.status).toBe('FAILED');
  });
});
