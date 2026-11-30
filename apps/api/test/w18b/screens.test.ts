import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, FakeConsent } from '../w44/helpers';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
const consent = new FakeConsent();
const pub = (path: string) => `/api/v1/public${path}`;

beforeAll(async () => {
  app = await startApp();
  a = await signup(app, 'W18B Alpha');
  b = await signup(app, 'W18B Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  bindPorts(app, { consent });
});
afterAll(async () => {
  await app?.close();
});

const FIELDS = [
  { key: 'name', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' },
  { key: 'email', label: 'Work email', type: 'email', required: true, mapTo: 'email' },
  { key: 'news', label: 'Email me news', type: 'consent', consent: { channel: 'email', purpose: 'marketing' } },
];
const submit = (slug: string, email: string, name = 'Ada Test') => request(app.getHttpServer()).post(pub(`/forms/${a.slug}/${slug}/submit`)).send({ data: { name, email } });

describe('sequences', () => {
  let id: string;
  it('lists a sequence with the kinds of its steps and detail with a count per step', async () => {
    const r = await A.post('/records/sequence', { name: 'Cadence', steps: [{ kind: 'email', delayDays: 0, subject: 'Hello', body: 'Hi' }, { kind: 'call_task', delayDays: 2, title: 'Call' }], settings: {} });
    expect(r.status).toBe(201);
    id = r.body.data.id;
    const o = (await A.get('/marketing/sequences/overview')).body.data;
    const row = o.sequences.find((s: { id: string }) => s.id === id);
    expect(row).toMatchObject({ name: 'Cadence', status: 'draft', kinds: ['email', 'call_task'], active: 0, enrolled: 0 });
    expect(o.totals).toMatchObject({ people: 0, dueToday: 0 });
    const d = (await A.get(`/marketing/sequences/${id}/detail`)).body.data;
    expect(d.steps.map((s: { day: number }) => s.day)).toEqual([0, 2]);
    expect(d.steps[0]).toMatchObject({ sent: 0, opened: 0, replied: 0 });
    expect(d.totals).toMatchObject({ enrolled: 0, replyRate: null });
  });

  it('pauses an active sequence and refuses to pause anything else', async () => {
    expect((await A.post(`/sequences/${id}/pause`)).status).toBe(409);
    expect((await A.post(`/sequences/${id}/activate`)).status).toBe(201);
    const p = await A.post(`/sequences/${id}/pause`);
    expect(p.status).toBe(201);
    expect(p.body.data.status).toBe('paused');
    expect((await A.get('/marketing/sequences/overview')).body.data.sequences.find((s: { id: string }) => s.id === id).status).toBe('paused');
  });

  it('keeps the new sending rules in the settings and rejects out-of-range ones on activation', async () => {
    const rules = { throttlePerMinute: 30, dailyLimitPerMailbox: 100, sendWindow: { start: '08:00', end: '18:00', timeZone: 'Africa/Lagos', weekdaysOnly: true }, stopOnReply: true, stopOnMeeting: true, stopOnDealClosed: true };
    expect((await A.patch(`/records/sequence/${id}`, { settings: rules })).status).toBe(200);
    expect((await A.post(`/sequences/${id}/activate`)).status).toBe(201);
    const d = (await A.get(`/marketing/sequences/${id}/detail`)).body.data;
    expect(d.sequence.settings).toMatchObject({ sendWindow: { start: '08:00' }, stopOnMeeting: true });
    expect((await A.patch(`/records/sequence/${id}`, { settings: { ...rules, sendWindow: { start: '8am', end: '18:00' } } })).status).toBe(200);
    expect((await A.post(`/sequences/${id}/activate`)).status).toBe(400);
  });

  it('is invisible to another workspace', async () => {
    expect((await B.get(`/marketing/sequences/${id}/detail`)).status).toBe(404);
    expect((await B.get('/marketing/sequences/overview')).body.data.sequences).toEqual([]);
  });
});

describe('forms', () => {
  it('counts views and submissions in the period, and flags forms that never ask for consent', async () => {
    const mk = async (slug: string, fields: unknown[]) => {
      const r = await A.post('/records/marketingForm', { name: `Form ${slug}`, slug, fields, target: 'contact', settings: { audience: 'contact' } });
      expect((await A.post(`/forms/${r.body.data.id}/publish`)).status).toBe(201);
      return r.body.data.id as string;
    };
    const withConsent = await mk('with-consent', FIELDS);
    const without = await mk('no-consent', FIELDS.filter((f) => f.type !== 'consent'));
    await request(app.getHttpServer()).get(pub(`/forms/${a.slug}/with-consent/page`)).expect(200);
    await request(app.getHttpServer()).get(pub(`/forms/${a.slug}/with-consent/embed.js`)).set('Referer', 'https://www.sahel.ng/contact').expect(200);
    await new Promise((r) => setTimeout(r, 150)); // views are written after the response
    expect((await submit('with-consent', 'one@w18b.test')).status).toBe(200);
    expect((await submit('no-consent', 'two@w18b.test')).status).toBe(200);
    expect((await submit('no-consent', 'three@w18b.test')).status).toBe(200);

    const o = (await A.get('/marketing/forms/overview?days=30')).body.data;
    const row = (id: string) => o.forms.find((f: { id: string }) => f.id === id);
    expect(row(withConsent)).toMatchObject({ views: 2, submits: 1, conversion: 50, hosted: true, embedHosts: ['www.sahel.ng'], hasConsent: true, type: 'lead_capture' });
    expect(row(without)).toMatchObject({ views: 0, submits: 2, conversion: null, hasConsent: false });
    expect(o.totals).toMatchObject({ submissions: 3, withoutConsent: 2, withoutConsentForm: 'Form no-consent' });
    expect((await A.get(`/marketing/forms/${withConsent}/summary`)).body.data).toMatchObject({ views: 2, submissions: 1, conversion: 50 });
    expect((await B.get('/marketing/forms/overview')).body.data.forms).toEqual([]);
    expect((await B.get(`/marketing/forms/${withConsent}/summary`)).status).toBe(404);
  });
});

describe('events', () => {
  let eventId: string;
  it('puts people on a waitlist once the seats are taken, instead of refusing them', async () => {
    const ev = await A.post('/records/marketingEvent', { name: 'Meetup', kind: 'in_person', status: 'open', capacity: 1, startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), hostName: 'Ngozi Eze' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    eventId = ev.body.data.id;
    const f = await A.post('/records/marketingForm', { name: 'Meetup form', slug: 'meetup', fields: FIELDS, target: 'contact', settings: { audience: 'contact', eventId } });
    expect((await A.post(`/forms/${f.body.data.id}/publish`)).status).toBe(201);
    expect((await submit('meetup', 'first@w18b.test', 'First Person')).status).toBe(200);
    expect((await submit('meetup', 'second@w18b.test', 'Second Person')).status).toBe(200);
    const d = (await A.get(`/marketing/events/${eventId}/detail`)).body.data;
    expect(d.totals).toMatchObject({ registered: 1, waitlist: 1, total: 2 });
    expect(d.event).toMatchObject({ name: 'Meetup', capacity: 1, host: 'Ngozi Eze' });
    const att = (await A.get(`/marketing/events/${eventId}/attendees`)).body.data;
    expect(att.map((x: { name: string }) => x.name)).toEqual(['First Person']); // the waitlist is not an attendee
  });

  it('filters attendees and groups the sources of registrations', async () => {
    expect((await A.get(`/marketing/events/${eventId}/attendees?status=attended`)).body.data).toEqual([]);
    expect((await A.get(`/marketing/events/${eventId}/attendees?search=first`)).body.data).toHaveLength(1);
    expect((await A.get(`/marketing/events/${eventId}/attendees?openDeal=yes`)).body.data).toEqual([]);
    const d = (await A.get(`/marketing/events/${eventId}/detail`)).body.data;
    expect(d.sources).toEqual([{ label: 'Direct', n: 2 }]);
  });

  it('adds and removes a reminder, and lists the event as upcoming', async () => {
    const bad = await A.post(`/marketing/events/${eventId}/reminders`, { title: 'x', channel: 'whatsapp', trigger: 'scheduled' });
    expect(bad.status).toBe(400); // a scheduled reminder needs a time
    const sendAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const r = await A.post(`/marketing/events/${eventId}/reminders`, { title: '2 days to go', channel: 'whatsapp', audience: 'confirmed', trigger: 'scheduled', sendAt });
    expect(r.status).toBe(201);
    let d = (await A.get(`/marketing/events/${eventId}/detail`)).body.data;
    expect(d.reminders).toMatchObject([{ title: '2 days to go', channel: 'whatsapp', audience: 'confirmed', status: 'scheduled', sentCount: 0 }]);
    const o = (await A.get('/marketing/events/overview')).body.data;
    expect(o.upcoming.find((e: { id: string }) => e.id === eventId)).toMatchObject({ registered: 1, reminders: 1 });
    expect((await A.delete(`/marketing/event-reminders/${r.body.data.id}`)).status).toBe(200);
    d = (await A.get(`/marketing/events/${eventId}/detail`)).body.data;
    expect(d.reminders).toEqual([]);
  });

  it('is invisible to another workspace', async () => {
    expect((await B.get(`/marketing/events/${eventId}/detail`)).status).toBe(404);
    expect((await B.get(`/marketing/events/${eventId}/attendees`)).status).toBe(404);
    expect((await B.post(`/marketing/events/${eventId}/reminders`, { title: 'x', channel: 'sms', trigger: 'on_registration' })).status).toBe(404);
    const o = (await B.get('/marketing/events/overview')).body.data;
    expect(o.upcoming).toEqual([]);
  });
});
