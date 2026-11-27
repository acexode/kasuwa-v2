import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ALL_PERMISSION_FLAGS, MEMBER_DEFAULT_FLAGS } from '@kasuwa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FormsService } from '../../src/modules/forms/forms.service';
import { MarketingWorkers, MARKETING_JOBS } from '../../src/modules/marketing/marketing.workers';
import type { LeadInput, LeadPort } from '../../src/modules/marketing/ports';
import { SegmentsService } from '../../src/modules/segments/segments.service';
import { RunEngineService } from '../../src/modules/workflows/run-engine.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, FakeConsent, mkPerson } from './helpers';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'Wiring');
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app?.close();
});

describe('standard objects', () => {
  it('registers the marketing objects as system metadata with working generic CRUD', async () => {
    const objs = (await A.get('/metadata/objects')).body.data as { apiName: string; isSystem: boolean }[];
    for (const o of ['segment', 'journey', 'marketingForm', 'landingPage', 'marketingEvent', 'eventRegistration', 'sequence']) {
      expect(objs.find((x) => x.apiName === o), o).toMatchObject({ isSystem: true });
    }
    const seg = await A.post('/records/segment', { name: 'Generic', objectType: 'person', rules: { filter: {} } });
    expect(seg.status).toBe(201);
    expect((await A.patch(`/records/segment/${seg.body.data.id}`, { name: 'Renamed' })).body.data.name).toBe('Renamed');
    expect((await A.post('/records/segment/query', { filter: { name: { eq: 'Renamed' } } })).body.data).toHaveLength(1);
    expect((await A.delete(`/records/segment/${seg.body.data.id}`)).status).toBe(204);
  });

  it('adds the marketing permission flags: admins get them, the default member role does not', () => {
    expect(ALL_PERMISSION_FLAGS).toEqual(expect.arrayContaining(['MARKETING_MANAGE', 'MARKETING_SEND']));
    expect(MEMBER_DEFAULT_FLAGS).not.toContain('MARKETING_MANAGE');
    expect(MEMBER_DEFAULT_FLAGS).not.toContain('MARKETING_SEND');
  });
});

describe('workflow registry (S5)', () => {
  it('adds marketing triggers and actions', async () => {
    const engine = app.get(RunEngineService);
    expect(engine.triggers.types()).toEqual(expect.arrayContaining(['ext.marketing_form_submitted', 'ext.marketing_journey_enrolled']));
    expect(engine.actions.types()).toEqual(expect.arrayContaining(['ext.marketing_enrol_journey', 'ext.marketing_recompute_score']));
    const trig = engine.triggers.get('ext.marketing_form_submitted')!;
    const ev = { type: 'marketing.form.submitted', payload: { formId: 'f1', personId: 'p1', submissionId: 's1' } };
    expect(trig.matches({}, ev, new Date())).toBe(true);
    expect(trig.matches({ formId: 'other' }, ev, new Date())).toBe(false);
    expect(trig.buildPayload(ev)).toEqual({ formId: 'f1', personId: 'p1', submissionId: 's1' });
  });

  it('the enrol action starts a journey for a contact', async () => {
    const consent = new FakeConsent();
    bindPorts(app, { consent });
    const p = await mkPerson(A, { first: 'Wf', email: 'wf@x.com' });
    const j = await A.post('/records/journey', { name: 'WF', entry: { kind: 'manual' }, definition: { start: 'w', steps: [{ id: 'w', type: 'wait', settings: { days: 1 }, next: null }] } });
    await A.post(`/marketing/journeys/${j.body.data.id}/activate`);
    const action = app.get(RunEngineService).actions.get('ext.marketing_enrol_journey')!;
    const ctx = { tenantId: t.tenantId, workflowId: 'wf-1' } as never;
    expect(await action.run({ journeyId: j.body.data.id, personId: p }, ctx)).toEqual({ kind: 'ok', output: { enrolled: true } });
    expect(await action.run({ journeyId: j.body.data.id, personId: p }, ctx)).toEqual({ kind: 'ok', output: { enrolled: false } }); // already in
    await expect(action.run({ journeyId: 'nope', personId: p }, ctx)).rejects.toThrow();
  });
});

describe('ports', () => {
  it('forms hand submissions to LEAD_PORT when it is bound, with the form as the source', async () => {
    const calls: { input: LeadInput; source: unknown }[] = [];
    const port: LeadPort = { captureLead: (_ctx, input, source) => { calls.push({ input, source }); return Promise.resolve({ personId: null, leadId: 'lead-1', created: true }); } };
    const forms = app.get(FormsService) as unknown as { leadPort?: LeadPort };
    forms.leadPort = port;
    const f = await A.post('/records/marketingForm', { name: 'Port form', slug: 'port-form', target: 'contact', fields: [{ key: 'email', label: 'Email', type: 'email', required: true, mapTo: 'email' }, { key: 'company', label: 'Company', type: 'text', mapTo: 'company' }] });
    await A.post(`/forms/${f.body.data.id}/publish`);
    const r = await request(app.getHttpServer()).post(`/api/v1/public/forms/${t.slug}/port-form/submit`).send({ data: { email: 'Port@Lead.io', company: 'Port Co' }, utm: { utm_source: 'x', evil: 'y' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toMatchObject({ email: 'port@lead.io', company: 'Port Co', utm: { utm_source: 'x' } });
    expect(calls[0]!.input.utm).not.toHaveProperty('evil');
    expect(calls[0]!.source).toMatchObject({ kind: 'form', id: f.body.data.id, target: 'contact' });
    forms.leadPort = undefined;
  });

  it('segments consult CONSENT_PORT, and treat a missing port as "not configured"', () => {
    const segs = app.get(SegmentsService);
    bindPorts(app, {});
    expect(segs.consentStatus()).toEqual({ configured: false });
    const consent = new FakeConsent();
    bindPorts(app, { consent });
    expect(segs.consentStatus()).toEqual({ configured: true });
    bindPorts(app, {});
  });
});

describe('background jobs', () => {
  it('declares every job and runs them for a tenant without error', async () => {
    const w = app.get(MarketingWorkers);
    for (const job of Object.keys(MARKETING_JOBS)) await expect(w.run(job as keyof typeof MARKETING_JOBS, [t.tenantId])).resolves.toBeUndefined();
    expect(Object.keys(MARKETING_JOBS).sort()).toEqual(['ab-decide', 'activity-sync', 'broadcast-send', 'journey-tick', 'score-recompute', 'segment-refresh', 'sequence-tick']);
  });
});
