import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let M: ReturnType<typeof api>; // a member without routing or script rights

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

beforeAll(async () => {
  app = await startApp();
  a = await signup(app, 'W14A Alpha');
  b = await signup(app, 'W14A Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  const member = await addMember(app, a, { role: 'Member' });
  M = api(app, member.token, a.slug);
});
afterAll(async () => {
  await app?.close();
});

describe('calls overview', () => {
  it('counts the period, classifies results and keeps tenants apart', async () => {
    const mk = (n: number, over: Record<string, unknown>) =>
      A.post('/records/call', {
        externalCallId: `w14a-${n}`, provider: 'demo', direction: 'INBOUND', status: 'ENDED', fromNumber: `+23480100000${n}`, toNumber: '+2341700550', startedAt: minutesAgo(5 + n),
        answeredAt: minutesAgo(5 + n), talkSeconds: 120, waitSeconds: 10, campaign: 'Billing', ...over,
      });
    expect((await mk(1, {})).status).toBe(201); // answered within the service level
    expect((await mk(2, { waitSeconds: 40, talkSeconds: 300, dispositionLabel: 'Resolved' })).status).toBe(201); // answered late
    expect((await mk(3, { status: 'MISSED', answeredAt: null, talkSeconds: 0, waitSeconds: 30 })).status).toBe(201); // missed
    expect((await mk(4, { status: 'MISSED', answeredAt: null, talkSeconds: 0, dispositionCode: 'VOICEMAIL', dispositionLabel: 'Voicemail left' })).status).toBe(201);
    expect((await mk(5, { direction: 'OUTBOUND', recordingRef: 'rec-5', toNumber: '+2348012345678' })).status).toBe(201);

    const res = await A.get('/telephony/calls/overview?range=today');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.stats).toMatchObject({ total: 5, inbound: 4, outbound: 1, inboundAnswered: 2, missedToReturn: 1, avgTalkSeconds: 180 });
    expect(d.stats.answeredPct).toBe(50);
    expect(d.stats.serviceLevelPct).toBe(25); // 1 of 4 inbound answered within 20 s
    expect(d.tabs).toEqual({ all: 5, missed: 1, voicemail: 1, outbound: 1, recorded: 1 });
    expect(d.rows).toHaveLength(5);
    const result = (n: number) => d.rows.find((r: { number: string }) => r.number.endsWith(`${n}`) || r.number === '+2348012345678')?.result;
    expect(result(3)).toBe('MISSED');
    expect(result(4)).toBe('VOICEMAIL');

    const missed = (await A.get('/telephony/calls/overview?range=today&tab=missed')).body.data;
    expect(missed.rows.map((r: { result: string }) => r.result)).toEqual(['MISSED']);
    expect(missed.total).toBe(1);
    const q = (await A.get('/telephony/calls/overview?range=today&q=1000002')).body.data;
    expect(q.rows).toHaveLength(1);
    expect((await A.get('/telephony/calls/overview?range=yesterday')).body.data.stats.total).toBe(0);
    expect((await A.get('/telephony/calls/overview?range=nope')).status).toBeGreaterThanOrEqual(400);

    // Another workspace sees none of it.
    const other = (await B.get('/telephony/calls/overview?range=today')).body.data;
    expect(other.stats.total).toBe(0);
    expect(other.rows).toEqual([]);
  });
});

describe('voice queues and the caller journey', () => {
  let billing = '';
  it('stores the new queue settings and reports the live queue view', async () => {
    const made = await A.post('/routing/queues', { name: 'Billing', mode: 'PULL', routingStrategy: 'SKILLS_FIRST', requiredSkills: ['Billing'], callbackAfterSeconds: 180, voicemailAfterSeconds: 600, slTargetPct: 90, slTargetSeconds: 15, menuKey: '1', memberIds: [a.memberId] });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ routingStrategy: 'SKILLS_FIRST', callbackAfterSeconds: 180, voicemailAfterSeconds: 600, slTargetPct: 90, slTargetSeconds: 15, menuKey: '1' });
    billing = made.body.data.id;
    expect((await A.post('/routing/queues', { name: 'Bad', routingStrategy: 'RANDOM' })).status).toBeGreaterThanOrEqual(400);
    // A PATCH that leaves them out keeps the settings.
    const patched = await A.patch(`/routing/queues/${billing}`, { name: 'Billing desk' });
    expect(patched.body.data).toMatchObject({ name: 'Billing desk', routingStrategy: 'SKILLS_FIRST', slTargetPct: 90 });

    const view = (await A.get('/telephony/queues')).body.data;
    expect(view.assignedAgents).toBe(1);
    expect(view.queues).toHaveLength(1);
    expect(view.queues[0]).toMatchObject({ name: 'Billing desk', agents: 1, waiting: 0, oldestWaitSeconds: 0, slTargetPct: 90, callbackAfterSeconds: 180 });
    expect(view.queues[0].keyLabel).toEqual({ key: '1', sub: null, via: null });
    expect((await B.get('/telephony/queues')).body.data.queues).toEqual([]);
  });

  it('saves the journey for admins, labels queue keys, and refuses malformed or unauthorised changes', async () => {
    const empty = (await A.get('/telephony/ivr')).body.data;
    expect(empty.updatedAt).toBeNull();
    expect(empty.config.keys).toEqual([]);

    const config = {
      number: '+234 1 700 0550', lineName: 'Main line',
      keys: [
        { key: '1', name: 'Billing and recharge', action: 'QUEUE', queueId: billing },
        { key: '2', name: 'Network', action: 'MENU', submenu: { name: 'Network', keys: [{ key: '1', name: 'Dropping', action: 'QUEUE', queueId: billing }] } },
      ],
    };
    expect((await M.put('/telephony/ivr', config)).status).toBe(403);
    expect((await A.put('/telephony/ivr', { ...config, keys: [{ key: 'x', name: 'Bad', action: 'QUEUE' }] })).status).toBeGreaterThanOrEqual(400);
    const saved = await A.put('/telephony/ivr', config);
    expect(saved.status).toBe(200);
    expect(saved.body.data.config).toMatchObject({ number: '+234 1 700 0550', noKey: { afterSeconds: 8, times: 2, then: 'ANY_AGENT' }, hold: { announceEverySeconds: 60 } });
    expect(saved.body.data.updatedAt).toBeTruthy();
    expect((await A.get('/telephony/queues')).body.data.queues[0].keyLabel).toEqual({ key: '1', sub: 'Billing and recharge', via: null });
    expect((await A.get('/telephony/calls/overview?range=today')).body.data.line).toEqual({ name: 'Main line', number: '+234 1 700 0550' });
    // Replacing keeps one row, and the other workspace still has none.
    await A.put('/telephony/ivr', { ...config, lineName: 'Support line' });
    expect((await A.get('/telephony/ivr')).body.data.config.lineName).toBe('Support line');
    expect((await B.get('/telephony/ivr')).body.data.config.number).toBeFalsy();
  });
});

describe('scripts for the call centre screens', () => {
  const graph = (over: Record<string, unknown> = {}) => ({
    start: 'hi',
    nodes: [
      { id: 'hi', type: 'say', name: 'Greeting', text: 'Hello {customer.first}, this is {agent.first}.', next: 'consent' },
      { id: 'consent', type: 'consent', text: 'May I record this call?', next: 'cb' },
      { id: 'cb', type: 'callback', text: 'Offer a call back.', next: 'xfer' },
      { id: 'xfer', type: 'transfer', target: 'Fraud desk' },
    ],
    translations: { ha: { hi: 'Sannu.' } },
    ...over,
  });
  let scriptId = '';

  it('lists status, steps, language coverage and where it runs', async () => {
    const made = await A.post('/scripts', { name: 'Consent script', queue: 'Billing desk', direction: 'INBOUND' });
    expect(made.status).toBe(201);
    scriptId = made.body.data.id;
    const v1 = (await A.post(`/scripts/${scriptId}/versions`, { graph: graph() })).body.data.id;
    let row = (await A.get('/scripts')).body.data.find((s: { id: string }) => s.id === scriptId);
    expect(row).toMatchObject({ queue: 'Billing desk', direction: 'INBOUND', liveVersion: null, draftOnly: true, hasUnpublishedChanges: false, steps: 4, calls30d: 0, completedPct: null });
    expect(row.languages).toEqual([{ code: 'en', pct: 100 }, { code: 'ha', pct: 33 }]);

    expect((await A.post(`/scripts/versions/${v1}/publish`)).status).toBe(200);
    row = (await A.get('/scripts')).body.data.find((s: { id: string }) => s.id === scriptId);
    expect(row).toMatchObject({ liveVersion: 1, draftOnly: false, hasUnpublishedChanges: false });
    await A.post(`/scripts/${scriptId}/versions`, { graph: graph() });
    row = (await A.get('/scripts')).body.data.find((s: { id: string }) => s.id === scriptId);
    expect(row).toMatchObject({ liveVersion: 1, latestVersion: 2, hasUnpublishedChanges: true });
    expect(row.editedBy).toBeTruthy();

    expect((await B.get('/scripts')).body.data).toEqual([]);
  });

  it('saves a half-written draft but refuses to publish it, and moves the script with a patch', async () => {
    const draft = await A.post(`/scripts/${scriptId}/versions`, { graph: graph({ nodes: [{ id: 'hi', type: 'say', text: '', next: 'bye' }, { id: 'bye', type: 'end' }] }) });
    expect(draft.status).toBe(201);
    const pub = await A.post(`/scripts/versions/${draft.body.data.id}/publish`);
    expect(pub.status).toBe(422);
    expect(JSON.stringify(pub.body)).toMatch(/no text to read/);
    const moved = await A.patch(`/scripts/${scriptId}`, { queue: 'SIM and line', direction: 'BOTH' });
    expect(moved.status).toBe(200);
    expect((await A.get(`/scripts/${scriptId}`)).body.data).toMatchObject({ queue: 'SIM and line', direction: 'BOTH' });
    expect((await M.patch(`/scripts/${scriptId}`, { queue: 'x' })).status).toBe(403);
  });

  it('runs consent, callback and transfer steps, rendering the short variable names', async () => {
    const live = (await A.get(`/scripts/${scriptId}`)).body.data.versions.find((v: { status: string }) => v.status === 'PUBLISHED');
    const run = await A.post('/scripts/runs', { versionId: live.id });
    expect(run.status).toBe(201);
    expect(run.body.data.node.id).toBe('hi');
    expect(run.body.data.node.renderedText).toMatch(/^Hello , this is /); // no call, so no customer; agent first name is filled
    const next = await A.post(`/scripts/runs/${run.body.data.runId}/advance`, {});
    expect(next.body.data.node.type).toBe('consent');
    const noAnswer = await A.post(`/scripts/runs/${run.body.data.runId}/advance`, {});
    expect(noAnswer.status).toBe(422);
    const yes = await A.post(`/scripts/runs/${run.body.data.runId}/advance`, { answer: 'Yes' });
    expect(yes.body.data.node.type).toBe('callback');
    const cb = await A.post(`/scripts/runs/${run.body.data.runId}/advance`, {});
    expect(cb.body.data).toMatchObject({ completed: true, answers: { consent: 'yes' } });
    expect(cb.body.data.node.type).toBe('transfer');
  });
});
