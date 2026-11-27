import { describe, expect, it } from 'vitest';
import { DiallerDriver, DiallerError, mapDiallerFrame, type FetchLike } from './drivers/dialler.driver';
import { FakeTelephonyDriver } from './drivers/fake.driver';
import { canonicalJson, normalizeNumber, numberTail } from './number';
import { callTriggers } from './registrations';
import type { ProviderConnection } from './provider';
import { signWebhook, verifyWebhook } from './webhook-signature';

const conn: ProviderConnection = { tenantId: 't', connectionId: 'c', provider: 'dialler', config: { baseUrl: 'https://dial.example/', externalTenantId: 'tenant-alpha' }, secrets: { apiToken: 'tok' } };

describe('number helpers', () => {
  it('normalises Nigerian national and international forms to E.164', () => {
    expect(normalizeNumber('0803 123 4567')).toBe('+2348031234567');
    expect(normalizeNumber('+234 (803) 123-4567')).toBe('+2348031234567');
    expect(normalizeNumber('2348031234567')).toBe('+2348031234567');
    expect(normalizeNumber('00447911123456')).toBe('+447911123456');
  });
  it('rejects things that are not phone numbers', () => {
    for (const bad of ['', null, undefined, 'abc', '12', '+', '1234567890123456789']) expect(normalizeNumber(bad as string)).toBeNull();
  });
  it('matches the same line across formats by its last nine digits', () => {
    expect(numberTail('+2348031234567')).toBe(numberTail('08031234567'));
  });
  it('canonicalises JSON independent of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe(canonicalJson({ a: { c: undefined, d: [1, { y: 2, z: 1 }] }, b: 1 }));
  });
});

describe('webhook signature', () => {
  const body = { events: [{ a: 1 }] };
  it('accepts a correct signature regardless of key order', () => {
    const sig = signWebhook('s3cret-s3cret-s3cret', body, 1000);
    expect(verifyWebhook('s3cret-s3cret-s3cret', sig, { events: [{ a: 1 }] }, 1000)).toBe(true);
  });
  it('rejects a wrong secret, a tampered body, a missing header and a stale timestamp', () => {
    const sig = signWebhook('s3cret-s3cret-s3cret', body, 1000);
    expect(verifyWebhook('other-secret-other', sig, body, 1000)).toBe(false);
    expect(verifyWebhook('s3cret-s3cret-s3cret', sig, { events: [{ a: 2 }] }, 1000)).toBe(false);
    expect(verifyWebhook('s3cret-s3cret-s3cret', undefined, body, 1000)).toBe(false);
    expect(verifyWebhook('s3cret-s3cret-s3cret', sig, body, 1000 + 301)).toBe(false);
    expect(verifyWebhook('', sig, body, 1000)).toBe(false);
  });
});

describe('dialler frame mapping', () => {
  const frame = (name: string, payload: Record<string, unknown>) => ({ type: 'event', stream: 'calls', event_id: `e-${name}`, occurred_at: '2026-11-30T10:00:00.000Z', name, payload });
  it('maps call state changes to ringing, answered and ended', () => {
    const k = (s: string) => mapDiallerFrame(frame('call.state_changed', { call_id: 'c1', new_state: s, campaign_id: 'camp', agent_id: 'a1' }))[0];
    expect(k('originating')).toMatchObject({ kind: 'call.ringing', externalCallId: 'c1', campaign: 'camp', externalAgentId: 'a1' });
    expect(k('bridged')).toMatchObject({ kind: 'call.answered' });
    expect(k('ended')).toMatchObject({ kind: 'call.ended' });
    expect(k('wrap_up')).toBeUndefined();
  });
  it('maps agent status, ignoring unknown statuses and non-event frames', () => {
    expect(mapDiallerFrame(frame('agent.state_changed', { agent_id: 'a1', new_status: 'on_call', current_call_id: 'c1' }))[0]).toMatchObject({ kind: 'agent.state', state: 'ON_CALL', callExternalId: 'c1' });
    expect(mapDiallerFrame(frame('agent.state_changed', { agent_id: 'a1', new_status: 'weird' }))).toEqual([]);
    expect(mapDiallerFrame({ type: 'system', name: 'connected' })).toEqual([]);
    expect(mapDiallerFrame(null)).toEqual([]);
  });
  it('carries optional relay enrichment (direction and numbers)', () => {
    const [e] = mapDiallerFrame(frame('call.state_changed', { call_id: 'c1', new_state: 'ringing', direction: 'inbound', caller_id_number: '08031234567', destination_number: '0700' }));
    expect(e).toMatchObject({ direction: 'INBOUND', from: '08031234567', to: '0700' });
  });
  it('accepts a single frame, an array or {frames}', () => {
    const d = new DiallerDriver();
    const f = frame('call.state_changed', { call_id: 'c1', new_state: 'ringing' });
    expect(d.normalizeEvents(f)).toHaveLength(1);
    expect(d.normalizeEvents([f, f])).toHaveLength(2);
    expect(d.normalizeEvents({ frames: [f] })).toHaveLength(1);
  });
});

describe('dialler driver REST calls', () => {
  const make = (handler: (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => { status: number; json?: unknown; body?: string }) => {
    const calls: { url: string; method?: string; headers?: Record<string, string>; body?: string }[] = [];
    const f: FetchLike = async (url, init = {}) => {
      calls.push({ url, ...init });
      const r = handler(url, init);
      return { ok: r.status < 400, status: r.status, headers: { get: () => null, forEach: () => undefined }, json: async () => r.json ?? {}, text: async () => r.body ?? '', body: null };
    };
    return { driver: new DiallerDriver(f), calls };
  };

  it('dials with bearer auth, tenant header and the documented body', async () => {
    const { driver, calls } = make(() => ({ status: 200, json: { call_id: 'fs-1', status: 'dialing' } }));
    expect(await driver.clickToCall(conn, { to: '+2348031234567', campaign: 'camp' })).toEqual({ externalCallId: 'fs-1', status: 'dialing' });
    expect(calls[0]).toMatchObject({ url: 'https://dial.example/v1/calls/dial', method: 'POST' });
    expect(calls[0]!.headers).toMatchObject({ authorization: 'Bearer tok', 'x-tenant-id': 'tenant-alpha' });
    expect(JSON.parse(calls[0]!.body!)).toEqual({ number: '+2348031234567', campaign_id: 'camp' });
  });
  it('hangs up, submits dispositions and controls campaigns on the documented paths', async () => {
    const { driver, calls } = make(() => ({ status: 200 }));
    await driver.hangup(conn, 'fs 1');
    await driver.submitDisposition(conn, 'fs-1', 'SALE', 'n');
    await driver.campaignControl(conn, 'camp-1', 'pause');
    await driver.campaignControl(conn, 'camp-1', 'start');
    expect(calls.map((c) => c.url.replace('https://dial.example/v1', ''))).toEqual(['/calls/fs%201/hangup', '/calls/fs-1/disposition', '/campaigns/camp-1/pause', '/campaigns/camp-1/resume']);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ disposition_code: 'SALE', notes: 'n' });
  });
  it('turns a call snapshot into direction and numbers, and a 404 into null', async () => {
    const ok = make(() => ({ status: 200, json: { direction: 'inbound', caller_id_number: '0803', destination_number: '0700' } }));
    expect(await ok.driver.callDetail(conn, 'x')).toEqual({ direction: 'INBOUND', from: '0803', to: '0700' });
    const gone = make(() => ({ status: 404 }));
    expect(await gone.driver.callDetail(conn, 'x')).toBeNull();
  });
  it('lists agents and the waiting queue', async () => {
    const { driver } = make((url) => (url.includes('/agents') ? { status: 200, json: { items: [{ id: 'a1', display_name: 'Ada', status: 'wrap_up', campaign_id: 'c', current_call_id: null }] } } : { status: 200, json: { items: [{ call_id: 'w1', caller_id_number: '0803', waiting_seconds: 12 }] } }));
    expect(await driver.listAgents(conn)).toEqual([expect.objectContaining({ externalAgentId: 'a1', state: 'WRAP_UP', name: 'Ada' })]);
    expect(await driver.listWaiting(conn)).toEqual([expect.objectContaining({ externalCallId: 'w1', waitingSeconds: 12 })]);
  });
  it('reports upstream failures and refuses to run without a base URL or token', async () => {
    const { driver } = make(() => ({ status: 409, body: 'busy' }));
    await expect(driver.hangup(conn, 'x')).rejects.toMatchObject({ status: 409 });
    await expect(driver.hangup({ ...conn, config: {} }, 'x')).rejects.toBeInstanceOf(DiallerError);
    await expect(driver.hangup({ ...conn, secrets: {} }, 'x')).rejects.toBeInstanceOf(DiallerError);
  });
});

describe('fake driver', () => {
  it('records actions and passes normalised events through', async () => {
    const d = new FakeTelephonyDriver();
    const r = await d.clickToCall(conn, { to: '+2348031234567' });
    expect(d.dialled[0]!.externalCallId).toBe(r.externalCallId);
    expect(d.normalizeEvents({ events: [{ kind: 'agent.state', eventId: 'e', at: 'x', externalAgentId: 'a', state: 'AVAILABLE' }] })).toHaveLength(1);
    expect(d.normalizeEvents({})).toEqual([]);
  });
});

describe('workflow triggers', () => {
  const ended = callTriggers.find((t) => t.type === 'ext.call_ended')!;
  const dispo = callTriggers.find((t) => t.type === 'ext.call_dispositioned')!;
  const ev = (type: string, payload: Record<string, unknown>) => ({ type, recordId: 'call-1', payload });
  it('matches by event type and optional filters', () => {
    expect(ended.matches({}, ev('call.ended', { direction: 'INBOUND' }), new Date())).toBe(true);
    expect(ended.matches({ direction: 'OUTBOUND' }, ev('call.ended', { direction: 'INBOUND' }), new Date())).toBe(false);
    expect(ended.matches({}, ev('call.missed', {}), new Date())).toBe(false);
    expect(dispo.matches({ dispositionCode: 'SALE' }, ev('call.dispositioned', { dispositionCode: 'SALE' }), new Date())).toBe(true);
    expect(dispo.matches({ dispositionCode: 'SALE' }, ev('call.dispositioned', { dispositionCode: 'NOPE' }), new Date())).toBe(false);
  });
  it('puts the call id first in the trigger payload', () => {
    expect(ended.buildPayload(ev('call.ended', { direction: 'INBOUND' }))).toEqual({ callId: 'call-1', direction: 'INBOUND' });
  });
});
