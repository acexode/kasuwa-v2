import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { row } from '../../src/core/db/db.service';
import { FormsService } from '../../src/modules/forms/forms.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';
import { bindPorts, exec, FakeConsent, mkPerson, q } from './helpers';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
const consent = new FakeConsent();
const pub = (path: string) => `/api/v1/public${path}`;
const get = (path: string) => request(app.getHttpServer()).get(pub(path));
const post = (path: string, body: object) => request(app.getHttpServer()).post(pub(path)).send(body);

const FIELDS = [
  { key: 'name', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' },
  { key: 'email', label: 'Work email', type: 'email', required: true, mapTo: 'email' },
  { key: 'phone', label: 'Phone', type: 'phone', mapTo: 'phone' },
  { key: 'company', label: 'Company', type: 'text', mapTo: 'company' },
  { key: 'news', label: 'Email me product news', type: 'consent', consent: { channel: 'email', purpose: 'marketing' } },
];

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'Forms & Tracking');
  A = api(app, t.token, t.slug);
  bindPorts(app, { consent });
});
afterAll(async () => {
  await app?.close();
});

const mkForm = async (slug: string, extra: Record<string, unknown> = {}, publish = true) => {
  const r = await A.post('/records/marketingForm', { name: `Form ${slug}`, slug, fields: FIELDS, target: 'contact', settings: { successMessage: 'Thanks, we will be in touch.' }, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  if (publish) expect((await A.post(`/forms/${r.body.data.id}/publish`)).status).toBe(201);
  return r.body.data.id as string;
};
const personByEmail = (email: string) => q<{ id: string; company_id: string | null } | null>(app, t.tenantId, (tx) => row(tx, sql`select id, company_id from person where lower(emails->>'primaryEmail') = ${email}`).then((r) => r ?? null) as never);

describe('forms', () => {
  let formId: string;
  beforeAll(async () => {
    formId = await mkForm('contact-us');
  });

  it('refuses to publish a form that cannot identify a contact, or has a bad slug', async () => {
    const noEmail = await A.post('/records/marketingForm', { name: 'x', slug: 'no-email', fields: [{ key: 'q', label: 'Q', type: 'text', mapTo: 'custom' }] });
    const r = await A.post(`/forms/${noEmail.body.data.id}/publish`);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('email or phone');
    const badSlug = await A.post('/records/marketingForm', { name: 'x', slug: 'Bad Slug!', fields: FIELDS });
    expect((await A.post(`/forms/${badSlug.body.data.id}/publish`)).status).toBe(400);
  });

  it('serves only the public part of a published form', async () => {
    const r = await get(`/forms/${t.slug}/contact-us`).expect(200);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(r.body.data.fields.map((f: { key: string }) => f.key)).toEqual(['name', 'email', 'phone', 'company', 'news']);
    expect(JSON.stringify(r.body)).not.toContain('mapTo');
    const draft = await mkForm('still-draft', {}, false);
    void draft;
    await get(`/forms/${t.slug}/still-draft`).expect(404);
    await get(`/forms/${t.slug}/missing`).expect(404);
    await get('/forms/no-such-tenant/contact-us').expect(404);
  });

  it('creates a contact, stores the submission with evidence, writes the consent ledger and de-duplicates', async () => {
    consent.recorded.length = 0;
    const body = { data: { name: 'Ada Obi', email: 'Ada@Lagos.io', phone: '08031230000', company: 'Lagos Labs', news: true }, utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'spring' }, visitorId: 'visitor-abc12345' };
    const r = await post(`/forms/${t.slug}/contact-us/submit`, body).expect(200);
    expect(r.body).toMatchObject({ ok: true, message: 'Thanks, we will be in touch.' });
    const p = (await personByEmail('ada@lagos.io'))!;
    expect(p.company_id).not.toBeNull();
    expect(consent.recorded).toEqual([expect.objectContaining({ personId: p.id, channel: 'email', purpose: 'marketing', granted: true, source: expect.stringContaining('form:') })]);

    const subs = (await A.get(`/forms/${formId}/submissions`)).body.data as { personId: string; consent: { label: string; ipHash: string | null }[]; utm: Record<string, string> }[];
    expect(subs).toHaveLength(1);
    expect(subs[0]!.consent[0]!.label).toBe('Email me product news');
    expect(subs[0]!.utm.utm_campaign).toBe('spring');
    expect((await A.get(`/records/marketingForm/${formId}`)).body.data.submitCount).toBe(1);

    // timeline and engagement
    expect(JSON.stringify((await A.get(`/timeline?object=person&id=${p.id}`)).body)).toContain('marketing.form-submitted');
    const act = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from marketing_activity where person_id = ${p.id} and kind = 'form_submitted'`) as never);
    expect(act.n).toBe(1);

    // the same email again maps to the same contact
    await post(`/forms/${t.slug}/contact-us/submit`, { data: { name: 'Ada Obi', email: 'ada@lagos.io' } }).expect(200);
    const count = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from person where lower(emails->>'primaryEmail') = 'ada@lagos.io'`) as never);
    expect(count.n).toBe(1);
    expect(((await A.get(`/forms/${formId}/submissions`)).body.data as unknown[]).length).toBe(2);
  });

  it('returns field errors and never stores a bad or bot submission', async () => {
    const bad = await post(`/forms/${t.slug}/contact-us/submit`, { data: { name: '', email: 'nope' } }).expect(400);
    expect(bad.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['email', 'name']);
    const before = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from person`) as never);
    await post(`/forms/${t.slug}/contact-us/submit`, { data: { name: 'Bot Bot', email: 'bot@spam.io', _hp: 'I am a robot' } }).expect(200);
    expect(await personByEmail('bot@spam.io')).toBeNull();
    const after = await q<{ n: number }>(app, t.tenantId, (tx) => row(tx, sql`select count(*)::int n from person`) as never);
    expect(after.n).toBe(before.n);
    await post(`/forms/${t.slug}/contact-us/submit`, 'garbage' as never).expect(400);
    await post(`/forms/${t.slug}/missing/submit`, { data: {} }).expect(404);
  });

  it('fails closed when a form asks for captcha and no verifier is bound, and verifies when one is', async () => {
    await mkForm('guarded', { settings: { captcha: { provider: 'turnstile' }, successMessage: 'ok' } });
    const body = { data: { name: 'Cap Tcha', email: 'cap@tcha.io' } };
    await post(`/forms/${t.slug}/guarded/submit`, body).expect(503);
    expect(await personByEmail('cap@tcha.io')).toBeNull();
    (app.get(FormsService) as unknown as { captcha: unknown }).captcha = { verify: (_p: string, token: string) => Promise.resolve(token === 'good') };
    await post(`/forms/${t.slug}/guarded/submit`, { ...body, captchaToken: 'bad' }).expect(400);
    await post(`/forms/${t.slug}/guarded/submit`, { ...body, captchaToken: 'good' }).expect(200);
    expect(await personByEmail('cap@tcha.io')).not.toBeNull();
    (app.get(FormsService) as unknown as { captcha: unknown }).captcha = undefined;
  });

  it('serves the embed script, the hosted page and CORS preflight', async () => {
    const js = await get(`/forms/${t.slug}/contact-us/embed.js`).expect(200);
    expect(js.headers['content-type']).toContain('javascript');
    expect(js.headers['access-control-allow-origin']).toBe('*');
    expect(js.text).toContain(`/api/v1/public/forms/${t.slug}/contact-us/submit`);
    const page = await get(`/forms/${t.slug}/contact-us/page`).expect(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.text).toContain('Work email');
    const pre = await request(app.getHttpServer()).options(pub(`/forms/${t.slug}/contact-us/submit`)).expect(204);
    expect(pre.headers['access-control-allow-origin']).toBe('*');
    const embed = (await A.get(`/forms/${formId}/embed`)).body.data;
    expect(embed.scriptTag).toContain('/embed.js');
    expect(embed.published).toBe(true);
  });
});

describe('landing pages', () => {
  it('renders published pages with escaped content and a CSP, and counts views', async () => {
    const fid = await mkForm('lp-form');
    const r = await A.post('/records/landingPage', {
      name: 'Spring', slug: 'spring', title: '<script>alert(1)</script>Spring sale', formId: fid, status: 'published',
      blocks: [{ type: 'hero', heading: '<img src=x onerror=alert(1)>Big', ctaText: 'Go', ctaHref: 'javascript:alert(1)' }, { type: 'text', body: 'Hello <b>there</b>' }, { type: 'form' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const page = await get(`/pages/${t.slug}/spring`).expect(200);
    expect(page.text).not.toContain('<img src=x');
    expect(page.text).not.toContain('javascript:');
    expect(page.text).not.toContain('<b>there</b>');
    expect(page.text).toContain('Work email');
    expect(page.headers['content-security-policy']).toMatch(/script-src 'nonce-[^']+'/);
    const nonce = /nonce="([^"]+)"/.exec(page.text)![1]!;
    expect(page.headers['content-security-policy']).toContain(nonce);
    expect((await A.get(`/records/landingPage/${r.body.data.id}`)).body.data.viewCount).toBe(1);

    const draft = await A.post('/records/landingPage', { name: 'Draft', slug: 'draft', title: 'd', blocks: [] });
    expect(draft.status).toBe(201);
    await get(`/pages/${t.slug}/draft`).expect(404);
  });

  it('submits from the page into the same pipeline', async () => {
    const r = await post(`/forms/${t.slug}/lp-form/submit`, { data: { name: 'Page Visitor', email: 'visitor@page.io' } }).expect(200);
    expect(r.body.ok).toBe(true);
    expect(await personByEmail('visitor@page.io')).not.toBeNull();
  });
});

describe('web visitor tracking', () => {
  let siteKey: string;
  let personId: string;

  it('gives the tenant a site key and snippet, and serves the script publicly', async () => {
    const r = (await A.get('/marketing/tracking/site')).body.data;
    siteKey = r.siteKey;
    expect(r.snippet).toContain(`/track/${siteKey}/k.js`);
    expect((await A.get('/marketing/tracking/site')).body.data.siteKey).toBe(siteKey); // stable
    const js = await get(`/track/${siteKey}/k.js`).expect(200);
    expect(js.headers['content-type']).toContain('javascript');
    expect(js.text).toContain(`/track/${siteKey}/pv`);
  });

  it('records anonymous visits, identifies through a link token, and shows visits on the timeline', async () => {
    personId = await mkPerson(A, { first: 'Visiting', email: 'visiting@x.com' });
    const vid = 'vis_0123456789';
    const anon = await post(`/track/${siteKey}/pv`, { visitorId: vid, url: 'https://shop.example/pricing?utm_source=newsletter&utm_campaign=june', title: 'Pricing' }).expect(202);
    expect(anon.body.data.identified).toBe(false);

    const link = (await A.post('/marketing/tracking/link', { personId, url: 'https://shop.example/pricing' })).body.data.url as string;
    const token = new URL(link).searchParams.get('kct')!;
    const known = await post(`/track/${siteKey}/pv`, { visitorId: vid, url: 'https://shop.example/pricing?utm_source=newsletter&utm_campaign=june', title: 'Pricing', token }).expect(202);
    expect(known.body.data.identified).toBe(true);
    // a second view of the same page within half an hour adds a visit but no second timeline entry
    await post(`/track/${siteKey}/pv`, { visitorId: vid, url: 'https://shop.example/pricing', title: 'Pricing' }).expect(202);
    await post(`/track/${siteKey}/pv`, { visitorId: vid, url: 'https://shop.example/about', title: 'About' }).expect(202);

    const visits = (await A.get(`/marketing/tracking/people/${personId}/visits`)).body.data as { path: string }[];
    expect(visits.map((v) => v.path).sort()).toEqual(['/about', '/pricing', '/pricing', '/pricing']); // earlier anonymous view was back-filled
    const tl = JSON.stringify((await A.get(`/timeline?object=person&id=${personId}`)).body);
    expect(tl).toContain('marketing.page-visited');
    expect((tl.match(/marketing\.page-visited/g) ?? []).length).toBeGreaterThanOrEqual(2); // pricing + about, coalesced per path
    const touches = (await A.get(`/marketing/attribution/people/${personId}/touches`)).body.data as { campaign: string }[];
    expect(touches.some((x) => x.campaign === 'june')).toBe(true);
  });

  it('ignores forged tokens, unknown sites and malformed beacons', async () => {
    const forged = await post(`/track/${siteKey}/pv`, { visitorId: 'forged_visitor1', url: 'https://x.test/', token: 'abc.def' }).expect(202);
    expect(forged.body.data.identified).toBe(false);
    await post('/track/not-a-site/pv', { visitorId: 'forged_visitor1', url: 'https://x.test/' }).expect(404);
    await post(`/track/${siteKey}/pv`, { visitorId: 'x', url: 'not a url' }).expect(400);
  });

  it('links an anonymous browser to the contact when they submit a form', async () => {
    const vid = 'vis_formlink001';
    await post(`/track/${siteKey}/pv`, { visitorId: vid, url: 'https://shop.example/landing' }).expect(202);
    await post(`/forms/${t.slug}/contact-us/submit`, { data: { name: 'Form Linker', email: 'linker@x.com' }, visitorId: vid }).expect(200);
    const p = (await personByEmail('linker@x.com'))!;
    const visits = (await A.get(`/marketing/tracking/people/${p.id}/visits`)).body.data as { path: string }[];
    expect(visits.map((v) => v.path)).toContain('/landing');
  });
});

describe('attribution and campaign influence', () => {
  it('captures first and last touch and shares revenue between campaigns by model', async () => {
    const p = await mkPerson(A, { first: 'Attrib', email: 'attrib@x.com' });
    const t0 = Date.now() - 20 * 86_400_000;
    for (const [i, c] of ['webinar', 'search', 'newsletter'].entries()) {
      await exec(app, t.tenantId, sql`insert into marketing_touch (tenant_id, person_id, source, medium, campaign, channel, touched_at) values (${t.tenantId}, ${p}, 's', 'm', ${c}, 'web', ${new Date(t0 + i * 86_400_000).toISOString()})`);
    }
    const s = (await A.get(`/marketing/attribution/person/${p}`)).body.data;
    expect(s.first.campaign).toBe('webinar');
    expect(s.last.campaign).toBe('newsletter');
    expect(s.count).toBe(3);

    const opp = await A.post('/records/opportunity', { name: 'Attributed deal', stage: 'WON', winLossReason: 'OTHER', pointOfContactId: p, amount: { amountMinor: '3000000', currencyCode: 'NGN' }, closeDate: new Date().toISOString().slice(0, 10) });
    expect(opp.status, JSON.stringify(opp.body)).toBe(201);
    expect((await A.get(`/marketing/attribution/opportunity/${opp.body.data.id}`)).body.data.first.campaign).toBe('webinar');

    const revenue = async (model: string) => {
      const r = (await A.get(`/marketing/attribution/influence?model=${model}`)).body.data as { rows: { campaign: string; revenueMinor: string; currencyCode: string }[] };
      return Object.fromEntries(r.rows.filter((x) => ['webinar', 'search', 'newsletter'].includes(x.campaign)).map((x) => [x.campaign, x.revenueMinor]));
    };
    expect(await revenue('first')).toEqual({ webinar: '3000000' });
    expect(await revenue('last')).toEqual({ newsletter: '3000000' });
    expect(await revenue('linear')).toEqual({ webinar: '1000000', search: '1000000', newsletter: '1000000' });
    expect((await A.get('/marketing/attribution/influence?model=sideways')).status).toBe(400);
  });
});

describe('events', () => {
  it('registers through a form up to capacity (then waitlists), checks people in and closes out no-shows', async () => {
    const ev = await A.post('/records/marketingEvent', { name: 'Launch night', kind: 'in_person', status: 'open', capacity: 2, location: 'Lagos' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    const eventId = ev.body.data.id as string;
    await mkForm('launch-night', { settings: { eventId, successMessage: 'You are registered' } });
    for (const [name, email] of [['Reg One', 'reg1@x.com'], ['Reg Two', 'reg2@x.com'], ['Reg Three', 'reg3@x.com']] as const) {
      const r = await post(`/forms/${t.slug}/launch-night/submit`, { data: { name, email } });
      expect(r.status, `${email}: ${JSON.stringify(r.body)}`).toBe(200); // the third lands on the waitlist (W18-B) instead of being refused
    }
    const all = (await A.get(`/marketing/events/${eventId}/registrations`)).body.data as { id: string; email: string; status: string }[];
    expect(all.find((r) => r.email === 'reg3@x.com')!.status).toBe('waitlist');
    const regs = all.filter((r) => r.status !== 'waitlist');
    expect(regs.map((r) => r.email)).toEqual(['reg1@x.com', 'reg2@x.com']);
    expect((await A.get(`/marketing/events/${eventId}/stats`)).body.data).toMatchObject({ registered: 2, attended: 0, capacity: 2 });

    const first = regs[0]!;
    expect((await A.post(`/marketing/registrations/${first.id}/check-in`)).body.data.status).toBe('attended');
    expect((await A.post(`/marketing/registrations/${first.id}/check-in`)).status).toBe(201); // idempotent
    expect((await A.get(`/marketing/events/${eventId}/stats`)).body.data).toMatchObject({ registered: 2, attended: 1, attendanceRate: 50 });

    // duplicate registration for the same email does not add a seat
    await post(`/forms/${t.slug}/launch-night/submit`, { data: { name: 'Reg One', email: 'reg1@x.com' } }).expect(200);
    expect(((await A.get(`/marketing/events/${eventId}/registrations`)).body.data as unknown[]).length).toBe(3);

    expect((await A.post(`/marketing/events/${eventId}/close-out`)).body.data).toEqual({ noShows: 1 });
    expect((await A.get(`/marketing/events/${eventId}/registrations?status=no_show`)).body.data).toHaveLength(1);
    expect((await A.get(`/records/marketingEvent/${eventId}`)).body.data.status).toBe('completed');
    expect((await A.post(`/marketing/registrations/${regs[1]!.id}/cancel`)).status).toBe(409); // already a no-show
  });
});

describe('public route rate limits', () => {
  it('throttles form submissions per IP', async () => {
    process.env.AUTH_THROTTLE_DISABLED = 'false';
    const app2 = await startApp();
    try {
      const results = await Promise.all(Array.from({ length: 16 }, () =>
        request(app2.getHttpServer()).post('/api/v1/public/forms/nobody/none/submit').set('X-Forwarded-For', '10.55.5.5').send({ data: {} })));
      const statuses = results.map((r) => r.status);
      expect(statuses, statuses.join(',')).toContain(429);
      expect(statuses.every((s) => s === 404 || s === 429)).toBe(true);
    } finally {
      process.env.AUTH_THROTTLE_DISABLED = 'true';
      await app2.close();
    }
  });
});
