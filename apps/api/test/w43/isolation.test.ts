import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { addMember, addProgramme, api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/**
 * W4-3 isolation: victim data lives in tenant T1 / programme P1. Each route is replayed as a foreign-tenant user, as a foreign
 * user presenting T1's tenant header, and as a T1 member who only belongs to P2. None may read, change or discover it.
 */
let app: NestExpressApplication;
let t1: TestTenant;
let t2: TestTenant;
let a1: ReturnType<typeof api>;
let foreign: ReturnType<typeof api>;
let p2Member: ReturnType<typeof api>;
let foreignWithVictimHeader: (method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, body?: object) => request.Test;
const ids: Record<string, string> = {};
let surveyToken = '';

beforeAll(async () => {
  app = await startApp();
  t1 = await signup(app, 'Svc Iso One');
  t2 = await signup(app, 'Svc Iso Two');
  const p2 = await addProgramme(app, t1.tenantId, 'P2');
  const m = await addMember(app, t1, { role: 'Member', programmeIds: [p2] });
  a1 = api(app, t1.token, t1.slug);
  foreign = api(app, t2.token, t2.slug);
  p2Member = api(app, m.token, t1.slug);
  foreignWithVictimHeader = (method, path, body) => {
    const r = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${t2.token}`).set('X-Kasuwa-Tenant', t1.slug);
    return body ? r.send(body) : r;
  };

  const tk = (await a1.post('/tickets', { subject: 'Victim ticket', description: 'secret details', requesterEmail: 'victim@example.com', programmeId: t1.programmeId })).body.data;
  ids.ticket = tk.id;
  ids.ticket2 = (await a1.post('/tickets', { subject: 'Victim ticket 2', requesterEmail: 'victim@example.com', programmeId: t1.programmeId })).body.data.id;
  ids.macro = (await a1.post('/macros', { name: 'Victim macro', replyTemplate: 'secret macro text' })).body.data.id;
  ids.policy = (await a1.post('/sla-policies', { name: 'Victim SLA', milestones: [{ kind: 'resolution', minutes: 60 }] })).body.data.id;
  ids.escalation = (await a1.post('/escalation-rules', { name: 'Victim esc', onEvent: 'breach', actions: [{ type: 'raise_priority' }] })).body.data.id;
  ids.survey = (await a1.post('/surveys', { name: 'Victim survey', kind: 'csat' })).body.data.id;
  ids.queue = (await a1.post('/records/ticketQueue', { name: 'Victim queue', programmeId: t1.programmeId })).body.data.id;
  ids.category = (await a1.post('/knowledge/categories', { name: 'Victim cat' })).body.data.id;
  ids.article = (await a1.post('/knowledge/articles', { title: 'Victim article', body: 'secret kb', programmeId: t1.programmeId })).body.data.id;
  ids.calendar = (await a1.get('/business-hours/calendars')).body.data[0].id;
  const company = (await a1.post('/records/company', { name: 'Victim Co', programmeId: t1.programmeId })).body.data.id;
  ids.entitlement = (await a1.post('/entitlements', { companyId: company, planName: 'Victim plan', kind: 'unlimited' })).body.data.id;
  void surveyToken;
});
afterAll(async () => { await app.close(); });

type Probe = { name: string; method: 'get' | 'post' | 'patch' | 'delete' | 'put'; path: () => string; body?: () => object };
const probes: Probe[] = [
  { name: 'ticket thread', method: 'get', path: () => `/tickets/${ids.ticket}/thread` },
  { name: 'ticket reply', method: 'post', path: () => `/tickets/${ids.ticket}/reply`, body: () => ({ body: 'hijack' }) },
  { name: 'ticket sla', method: 'get', path: () => `/tickets/${ids.ticket}/sla` },
  { name: 'ticket merge (source)', method: 'post', path: () => `/tickets/${ids.ticket}/merge`, body: () => ({ intoTicketId: ids.ticket2 }) },
  { name: 'ticket split', method: 'post', path: () => `/tickets/${ids.ticket}/split`, body: () => ({ messageIds: ['00000000-0000-4000-8000-000000000001'] }) },
  { name: 'ticket children', method: 'get', path: () => `/tickets/${ids.ticket}/children` },
  { name: 'ticket child create', method: 'post', path: () => `/tickets/${ids.ticket}/children`, body: () => ({ subject: 'x' }) },
  { name: 'ticket assign', method: 'post', path: () => `/tickets/${ids.ticket}/assign`, body: () => ({ memberId: t1.memberId }) },
  { name: 'ticket macro', method: 'post', path: () => `/tickets/${ids.ticket}/macros/${ids.macro}` },
  { name: 'ticket suggestions', method: 'get', path: () => `/tickets/${ids.ticket}/suggested-articles` },
  { name: 'ticket survey', method: 'get', path: () => `/tickets/${ids.ticket}/survey` },
  { name: 'ticket survey send', method: 'post', path: () => `/tickets/${ids.ticket}/survey/${ids.survey}/send` },
  { name: 'ticket record', method: 'get', path: () => `/records/ticket/${ids.ticket}` },
  { name: 'queue members', method: 'get', path: () => `/ticket-queues/${ids.queue}/members` },
  { name: 'queue member add', method: 'put', path: () => `/ticket-queues/${ids.queue}/members`, body: () => ({ memberId: t1.memberId }) },
  { name: 'macro update', method: 'patch', path: () => `/macros/${ids.macro}`, body: () => ({ name: 'hijacked' }) },
  { name: 'macro delete', method: 'delete', path: () => `/macros/${ids.macro}` },
  { name: 'policy update', method: 'patch', path: () => `/sla-policies/${ids.policy}`, body: () => ({ name: 'hijacked' }) },
  { name: 'policy delete', method: 'delete', path: () => `/sla-policies/${ids.policy}` },
  { name: 'escalation delete', method: 'delete', path: () => `/escalation-rules/${ids.escalation}` },
  { name: 'entitlement consume', method: 'post', path: () => `/entitlements/${ids.entitlement}/consume`, body: () => ({ amount: 1 }) },
  { name: 'survey get', method: 'get', path: () => `/surveys/${ids.survey}` },
  { name: 'survey results', method: 'get', path: () => `/surveys/${ids.survey}/results` },
  { name: 'survey delete', method: 'delete', path: () => `/surveys/${ids.survey}` },
  { name: 'article submit', method: 'post', path: () => `/knowledge/articles/${ids.article}/submit`, body: () => ({}) },
  { name: 'article update', method: 'patch', path: () => `/knowledge/articles/${ids.article}`, body: () => ({ title: 'hijacked' }) },
  { name: 'article versions', method: 'get', path: () => `/knowledge/articles/${ids.article}/versions` },
  { name: 'article translations', method: 'get', path: () => `/knowledge/articles/${ids.article}/translations` },
  { name: 'category delete', method: 'delete', path: () => `/knowledge/categories/${ids.category}` },
  { name: 'calendar get', method: 'get', path: () => `/business-hours/calendars/${ids.calendar}` },
  { name: 'calendar update', method: 'patch', path: () => `/business-hours/calendars/${ids.calendar}`, body: () => ({ name: 'hijacked' }) },
  { name: 'calendar preview', method: 'get', path: () => `/business-hours/calendars/${ids.calendar}/preview?minutes=5` },
];

const lists = ['/sla-policies', '/escalation-rules', '/macros', '/surveys', '/entitlements', '/ticket-routing-rules', '/knowledge/categories', '/business-hours/calendars', '/business-hours/holiday-sets', '/records/ticket', '/records/ticketQueue', '/records/knowledgeArticle', '/records/surveyResponse'];

const denied = (status: number): boolean => [401, 403, 404].includes(status);

describe('foreign tenant', () => {
  for (const p of probes) {
    it(`cannot reach ${p.name}`, async () => {
      const r = await foreign[p.method === 'put' ? 'raw' : p.method](...(p.method === 'put' ? ['put' as const, p.path()] : [p.path()]) as [string]).send?.(p.body?.() ?? {});
      expect(denied(r.status), `${p.name} -> ${r.status}`).toBe(true);
    });
    it(`cannot reach ${p.name} by presenting the victim's tenant header`, async () => {
      const r = await foreignWithVictimHeader(p.method, p.path(), p.body?.());
      expect(denied(r.status), `${p.name} -> ${r.status}`).toBe(true);
    });
  }

  for (const l of lists) {
    it(`list ${l} never leaks victim ids`, async () => {
      const r = await foreign.get(l);
      expect(r.status).toBe(200);
      const text = JSON.stringify(r.body);
      for (const [k, v] of Object.entries(ids)) expect(text.includes(v), `${l} leaked ${k}`).toBe(false);
    });
  }
});

describe('same tenant, other programme', () => {
  it('cannot read or write programme-scoped service data', async () => {
    for (const p of probes.filter((x) => /ticket|article/.test(x.name) && !/survey send/.test(x.name))) {
      const r = await p2Member[p.method === 'put' ? 'raw' : p.method](...(p.method === 'put' ? ['put' as const, p.path()] : [p.path()]) as [string]).send?.(p.body?.() ?? {});
      expect(denied(r.status) || r.status === 422, `${p.name} -> ${r.status}`).toBe(true);
    }
  });

  it('lists exclude other programmes tickets, queues and articles', async () => {
    for (const l of ['/records/ticket', '/records/ticketQueue', '/records/knowledgeArticle']) {
      const r = await p2Member.get(l);
      expect(r.status).toBe(200);
      expect(r.body.data).toEqual([]);
    }
    const search = await p2Member.get('/knowledge/search?q=victim%20article%20secret');
    expect(search.body.data).toEqual([]);
  });

  it('cannot create a ticket in a programme it is not part of', async () => {
    const r = await p2Member.post('/tickets', { subject: 'sneaky', requesterEmail: 'a@b.com', programmeId: t1.programmeId });
    expect([403, 404, 422].includes(r.status), `-> ${r.status}`).toBe(true);
  });
});

describe('public survey page', () => {
  it('rejects forged tokens and tokens for other tenants', async () => {
    const http = request(app.getHttpServer());
    expect((await http.get('/api/v1/public/surveys/not-a-token')).status).toBe(404);
    expect((await http.post('/api/v1/public/surveys/a.b').send({ score: 5 })).status).toBe(404);
    const forged = `${Buffer.from(JSON.stringify({ t: t1.tenantId, i: '00000000-0000-4000-8000-000000000001' })).toString('base64url')}.AAAA`;
    expect((await http.get(`/api/v1/public/surveys/${forged}`)).status).toBe(404);
  });
});

describe('authentication', () => {
  it('service routes require a token', async () => {
    const http = request(app.getHttpServer());
    for (const path of ['/macros', '/sla-policies', '/surveys', '/knowledge/categories', '/business-hours/calendars', `/tickets/${ids.ticket}/thread`]) {
      expect((await http.get(`/api/v1${path}`)).status, path).toBe(401);
    }
  });
});
