import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapDiallerFrame, DiallerDriver } from './drivers/dialler.driver';
import { canonicalJson } from './number';
import { signWebhook, verifyWebhook } from './webhook-signature';

const dir = join(__dirname, '../../../../../docs/relay-handshake');
const fx = (n: string) => JSON.parse(readFileSync(join(dir, 'fixtures', `${n}.json`), 'utf8'));
const PERSON = '3f1c2a9e-5b7d-4e21-9a6c-0d8e4b7a1c11';
const TICKET = '5d2b9c64-8a1e-4f30-b7c2-6e9a0d3f2b22';

describe('relay handshake fixtures', () => {
  it('every fixture normalises and carries the echoed ids', () => {
    for (const [file, kind] of [['call.ringing', 'call.ringing'], ['call.answered', 'call.answered'], ['call.ended', 'call.ended'], ['call.recording', 'call.ended'], ['call.dispositioned', 'call.dispositioned']] as const) {
      const [ev] = mapDiallerFrame(fx(file));
      expect(ev?.kind, file).toBe(kind);
      expect(ev).toMatchObject({ externalCallId: 'call_01HZX', externalAgentId: 'agt_17', campaign: 'cmp_decem', personId: PERSON, externalRef: { type: 'ticket', id: TICKET } });
    }
  });
  it('maps direction, numbers, disposition, recording and agent state', () => {
    expect(mapDiallerFrame(fx('call.ringing'))[0]).toMatchObject({ direction: 'OUTBOUND', from: '+2348001230000', to: '+2348031112233' });
    expect(mapDiallerFrame(fx('call.dispositioned'))[0]).toMatchObject({ dispositionCode: 'RESOLVED', notes: 'Roaming enabled' });
    expect(mapDiallerFrame(fx('call.recording'))[0]).toMatchObject({ recordingRef: 'rec/2026/12/18/call_01HZX.wav' });
    expect(mapDiallerFrame(fx('agent.state'))[0]).toMatchObject({ kind: 'agent.state', externalAgentId: 'agt_17', state: 'WRAP_UP', callExternalId: 'call_01HZX' });
  });
  it('ignores a frame without a call or agent id', () => {
    expect(mapDiallerFrame({ type: 'event', name: 'call.state_changed', payload: { new_state: 'ringing' } })).toEqual([]);
  });
});

describe('signature vectors', () => {
  const v = JSON.parse(readFileSync(join(dir, 'signature-vectors.json'), 'utf8')) as { secret: string; t: number; vectors: { input: unknown; canonical: string; header: string }[] };
  it('matches byte for byte', () => {
    for (const x of v.vectors) {
      expect(canonicalJson(x.input)).toBe(x.canonical);
      expect(signWebhook(v.secret, x.input, v.t)).toBe(x.header);
      expect(verifyWebhook(v.secret, x.header, x.input, v.t + 299)).toBe(true);
      expect(verifyWebhook(v.secret, x.header, x.input, v.t + 301)).toBe(false);
    }
  });
});

describe('dial request', () => {
  it('sends agent, caller id, person and ref', async () => {
    let body: Record<string, unknown> = {};
    const d = new DiallerDriver((async (_u: string, init?: { body?: string }) => { body = JSON.parse(init?.body ?? '{}'); return { ok: true, status: 200, headers: { get: () => null, forEach: () => {} }, json: async () => ({ call_id: 'c1' }), text: async () => '{"call_id":"c1"}', body: null }; }) as never);
    await d.clickToCall({ tenantId: 't', connectionId: 'c', provider: 'dialler', config: { baseUrl: 'http://x', externalTenantId: 'zuma' }, secrets: { apiToken: 'k' } }, { to: '+2348031112233', campaign: 'cmp', externalAgentId: 'agt_17', callerId: '+2348001230000', personId: PERSON, externalRef: { type: 'ticket', id: TICKET } });
    expect(body).toEqual({ number: '+2348031112233', campaign_id: 'cmp', agent_id: 'agt_17', caller_id_number: '+2348001230000', external_person_id: PERSON, external_ref: { type: 'ticket', id: TICKET } });
  });
});
