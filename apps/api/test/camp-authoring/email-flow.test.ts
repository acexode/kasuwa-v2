import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { emptyDesign, newBlock, wrapDynamic } from '@kasuwa/shared';
import { row, rows } from '../../src/core/db/db.service';
import { CampaignsService } from '../../src/modules/campaigns/campaigns.service';
import { EmailDesignService } from '../../src/modules/campaigns/email-design.service';
import { BroadcastsService } from '../../src/modules/marketing/broadcasts.service';
import { AB_VARIABLES, AbExperimentInput } from '../../src/modules/marketing/ab-experiments.service';
import { AbTestService } from '../../src/modules/marketing/ab-tests.service';
import { LogMailer } from '../../src/modules/messaging/mailer/mailer';
import type { ConsentPort } from '../../src/modules/marketing/ports';
import { createHarness, type TenantFixture } from '../support/harness';

const h = createHarness();
let t: TenantFixture;
let other: TenantFixture;
let mailer: LogMailer;
let svc: CampaignsService;
let design: EmailDesignService;
let ab: AbTestService;
const denied = new Set<string>();
const consent: ConsentPort = {
  configured: true,
  canContact: async (_tx, _t, q) => (denied.has(q.personId) ? { allowed: false, reason: 'no_consent' } : { allowed: true }),
  record: async () => undefined,
};

beforeAll(async () => {
  t = await h.tenant('camp-auth');
  other = await h.tenant('camp-auth-other');
  mailer = new LogMailer();
  svc = new CampaignsService(h.db, mailer, h.tracking, 'secret', 'http://pub.test');
  design = new EmailDesignService(h.db);
  ab = new AbTestService(h.db, svc);
  new BroadcastsService(h.db, consent, undefined, svc).onModuleInit();
});
afterAll(() => h.db.onApplicationShutdown());

let n = 0;
const person = async (opts: { first?: string; city?: string; email?: string | null } = {}) => {
  const email = opts.email === null ? null : (opts.email ?? `p${++n}-${t.tenantId.slice(0, 4)}@x.com`);
  const r = await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name, city, emails) values (${t.tenantId}, ${JSON.stringify({ firstName: opts.first ?? 'Ada', lastName: 'L' })}::jsonb, ${opts.city ?? null}, ${email ? JSON.stringify({ primaryEmail: email, additionalEmails: [] }) : null}::jsonb) returning id`));
  return { id: r!.id, email };
};
const segmentOf = async (ids: string[], notContactable: string[] = []) => {
  const s = await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into segment (tenant_id, name, object_type) values (${t.tenantId}, ${`Seg ${++n}`}, 'person') returning id`));
  for (const id of ids) await h.exec(t, sql`insert into segment_member (tenant_id, segment_id, record_id, contactable) values (${t.tenantId}, ${s!.id}, ${id}, ${!notContactable.includes(id)})`);
  return s!.id;
};
const listWith = async (emails: string[]) => {
  const l = await svc.createList(t.ctx, `L${++n}`);
  await svc.addMembers(t.ctx, l.id, emails.map((email) => ({ email })));
  return l.id;
};
/** Problem exceptions keep their message in `detail`. */
const problem = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toMatchObject({ detail: expect.stringMatching(re) });
const base = { fromEmail: 'news@mail.acme.com', subject: 'Hello', bodyHtml: '<p>Hi {{person.name.firstName|there}} <a href="https://shop.com/offer">offer</a></p>' };

describe('content', () => {
  it('renders a designer document on the server and keeps the document', async () => {
    const d = emptyDesign();
    d.blocks = [{ ...newBlock('text'), html: '<p>Hello <script>x()</script>world</p>' }, newBlock('footer')];
    const { id } = await svc.create(t.ctx, { ...base, name: 'Designed', bodyHtml: undefined, design: d, listId: await listWith(['d1@x.com']) });
    const c = (await svc.get(t.ctx, id))!;
    expect(c.body_html).toContain('<table');
    expect(c.body_html).not.toContain('<script');
    expect(c.design).toMatchObject({ v: 1 });
  });
  it('rejects an invalid design and strips scripts from raw HTML', async () => {
    await problem(svc.create(t.ctx, { ...base, name: 'Bad', design: { v: 1, blocks: [{ type: 'nope' }] } }), /not valid/);
    const { id } = await svc.create(t.ctx, { ...base, name: 'Raw', bodyHtml: '<p onclick="x()">a</p><script>1</script>' });
    expect((await svc.get(t.ctx, id))!.body_html).toBe('<p>a</p>');
  });
  it('allows only one audience kind', async () => {
    await problem(svc.create(t.ctx, { ...base, name: 'Two', listId: await listWith(['a@x.com']), segmentId: await segmentOf([]) }), /one audience/i);
  });
});

describe('sending', () => {
  it('adds the preheader and plain text, tags links with UTM, and decides dynamic blocks per person', async () => {
    const vip = await person({ first: 'Vee', city: 'Lagos' });
    const plain = await person({ first: 'Pat', city: 'Abuja' });
    const seg = await segmentOf([vip.id]);
    const html = `<p>Hi {{person.name.firstName}}</p>${wrapDynamic('<p>Lagos offer</p>', { kind: 'field', field: 'person.city', op: 'eq', value: 'lagos' })}${wrapDynamic('<p>VIP corner</p>', { kind: 'segment', segmentId: seg })}<a href="https://shop.com/offer">offer</a>`;
    const l = await svc.createList(t.ctx, `dyn${++n}`);
    await svc.addPeople(t.ctx, l.id, [vip.id, plain.id]);
    const { id } = await svc.create(t.ctx, { ...base, name: 'Spring Sale', bodyHtml: html, listId: l.id, preheader: 'Hi {{person.name.firstName}}, a peek', utm: { enabled: true, source: 'kasuwa', medium: 'email', campaign: '' } });
    await svc.schedule(t.ctx, id);
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    const toVip = mailer.sent.find((m) => m.to === vip.email)!;
    const toPlain = mailer.sent.find((m) => m.to === plain.email)!;
    expect(toVip.html).toContain('Lagos offer');
    expect(toVip.html).toContain('VIP corner');
    expect(toPlain.html).not.toContain('Lagos offer');
    expect(toPlain.html).not.toContain('VIP corner');
    expect(toPlain.html).not.toContain('kasuwa:if');
    expect(toVip.html).toContain('Hi Vee, a peek');
    expect(toVip.text).toContain('Hi Vee');
    expect(toVip.text).toMatch(/\/unsubscribe\//);
    expect(toVip.text).not.toContain('a peek'); // preheader is not in the text part
    const target = await h.q(t, (tx) => row<{ target_url: string }>(tx, sql`select s.target_url from short_link s join campaign_delivery d on d.id = s.delivery_id where d.campaign_id = ${id} and d.email = ${vip.email} and s.target_url like 'https://shop.com%'`));
    expect(target!.target_url).toBe('https://shop.com/offer?utm_source=kasuwa&utm_medium=email&utm_campaign=spring_sale');
  });

  it('uses the author-written plain text when there is one', async () => {
    const { id } = await svc.create(t.ctx, { ...base, name: 'Plain', listId: await listWith(['pt@x.com']), plainText: 'Plain hello {{email}}' });
    await svc.schedule(t.ctx, id);
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    expect(mailer.sent.find((m) => m.to === 'pt@x.com')!.text).toMatch(/^Plain hello pt@x\.com\n\nUnsubscribe: /);
  });
});

describe('segment audiences', () => {
  it('sends to a segment through the same pipeline, leaving out people without consent, suppressed or without an address', async () => {
    const ok = await person();
    const noConsent = await person();
    const suppressed = await person();
    const noEmail = await person({ email: null });
        await h.exec(t, sql`insert into email_suppression (tenant_id, email, reason) values (${t.tenantId}, ${suppressed.email}, 'bounce')`);
    const seg = await segmentOf([ok.id, noConsent.id, suppressed.id, noEmail.id], [noConsent.id]);
    const { id } = await svc.create(t.ctx, { ...base, name: 'Seg send', segmentId: seg });
    const res = await svc.schedule(t.ctx, id);
    expect(res).toMatchObject({ status: 'sending', recipients: 1 });
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    expect(mailer.sent.map((m) => m.to)).toEqual([ok.email]);
    expect(mailer.sent[0]!.headers!['List-Unsubscribe']).toContain('/unsubscribe/');
    expect(mailer.sent[0]!.html).toContain('/api/v1/t/c/'); // tracked
    const log = await h.q(t, (tx) => rows(tx, sql`select source, source_id from marketing_send_log where person_id = ${ok.id}`));
    expect(log).toEqual([{ source: 'broadcast', source_id: id }]);
    expect(await svc.stats(t.ctx, id)).toMatchObject({ recipients: 1, sent: 1 });
  });

  it('refuses a send when nobody in the segment can be emailed', async () => {
    const p = await person();
    const { id } = await svc.create(t.ctx, { ...base, name: 'Nobody', segmentId: await segmentOf([p.id], [p.id]) });
    await expect(svc.schedule(t.ctx, id)).rejects.toThrow(/Nobody in this audience/);
  });

  it('switching audience on a draft replaces the old one', async () => {
    const { id } = await svc.create(t.ctx, { ...base, name: 'Switch', listId: await listWith(['s@x.com']) });
    const seg = await segmentOf([]);
    await svc.update(t.ctx, id, { segmentId: seg });
    expect(await svc.get(t.ctx, id)).toMatchObject({ list_id: null, segment_id: seg });
    await svc.update(t.ctx, id, { name: 'Renamed' });
    expect(await svc.get(t.ctx, id)).toMatchObject({ name: 'Renamed', segment_id: seg });
  });
});

describe('resend to non-openers', () => {
  it('drafts a follow-up for people who did not open or click, once', async () => {
    const emails = ['r1@x.com', 'r2@x.com', 'r3@x.com', 'r4@x.com'];
    const { id } = await svc.create(t.ctx, { ...base, name: 'Original', listId: await listWith(emails) });
    await problem(svc.resendToNonOpeners(t.ctx, id), /finished sending/);
    await svc.schedule(t.ctx, id);
    await svc.sendTick(t.tenantId);
    await h.exec(t, sql`update campaign_delivery set opened_at = now() where campaign_id = ${id} and email = 'r1@x.com'`);
    await h.exec(t, sql`update campaign_delivery set clicked_at = now() where campaign_id = ${id} and email = 'r2@x.com'`);
    const r = await svc.resendToNonOpeners(t.ctx, id, { subject: 'Did you see this?' });
    expect(r.recipients).toBe(2);
    expect(await svc.get(t.ctx, r.id)).toMatchObject({ status: 'draft', subject: 'Did you see this?', parent_campaign_id: id, resend_kind: 'non_openers', name: 'Original (resend)' });
    expect(await svc.schedule(t.ctx, r.id)).toMatchObject({ recipients: 2 });
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(['r3@x.com', 'r4@x.com']);
    await problem(svc.resendToNonOpeners(t.ctx, id), /already been sent a resend/);
  });
});

describe('email A/B', () => {
  it('runs a subject test on a segment campaign (variants carry their own subject, the rest stays the same)', async () => {
    const ps = await Promise.all([1, 2, 3, 4].map(() => person()));
    const seg = await segmentOf(ps.map((p) => p.id));
    const { id } = await svc.create(t.ctx, { ...base, name: 'AB', subject: 'Control', segmentId: seg, preheader: 'Base preheader' });
    await problem(ab.configure(t.ctx, id, { variable: 'subject', testPercent: 100, variants: [{ label: 'A', percent: 50 }, { label: 'B', subject: 'B only', percent: 50 }] }), /own subject/);
    await ab.configure(t.ctx, id, { variable: 'subject', testPercent: 100, variants: [{ label: 'A', subject: 'Subject A', percent: 50 }, { label: 'B', subject: 'Subject B', percent: 50 }] });
    const started = await ab.start(t.ctx, id);
    expect(started!.variable).toBe('subject');
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    expect(new Set(mailer.sent.map((m) => m.subject))).toEqual(new Set(['Subject A', 'Subject B']));
    expect(mailer.sent.every((m) => m.html!.includes('Base preheader'))).toBe(true);
  });

  it('can vary the preheader and sender name per version', async () => {
    const { id } = await svc.create(t.ctx, { ...base, name: 'AB pre', listId: await listWith(['q1@x.com', 'q2@x.com']), fromName: 'Base Co' });
    await ab.configure(t.ctx, id, { variable: 'preheader', testPercent: 100, variants: [{ label: 'A', preheader: 'Pre A', percent: 50 }, { label: 'B', preheader: 'Pre B', percent: 50 }] });
    await ab.start(t.ctx, id);
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    const seen = mailer.sent.map((m) => /Pre [AB]/.exec(m.html!)![0]).sort();
    expect(seen).toEqual(['Pre A', 'Pre B']);
    expect(mailer.sent.every((m) => (m.from as { name: string }).name === 'Base Co')).toBe(true);
  });
});

describe('templates, saved blocks and helpers', () => {
  it('lists starters, saves a workspace template and keeps it private to the tenant', async () => {
    const d = emptyDesign();
    d.blocks = [newBlock('text'), newBlock('footer')];
    const { id } = await design.saveTemplate(t.ctx, { name: 'Mine', subject: 'S', design: d });
    const mine = await design.listTemplates(t.ctx);
    expect(mine.some((x) => x.id === id && !x.starter)).toBe(true);
    expect(mine.filter((x) => x.starter).length).toBeGreaterThanOrEqual(5);
    expect((await design.getTemplate(t.ctx, id)).bodyHtml).toContain('<table');
    expect((await design.getTemplate(t.ctx, 'starter:newsletter')).design).not.toBeNull();
    expect((await design.listTemplates(other.ctx)).some((x) => x.id === id)).toBe(false);
    await problem(design.getTemplate(other.ctx, id), /not found/i);
    await design.deleteTemplate(other.ctx, id); // cannot delete across tenants
    expect((await design.listTemplates(t.ctx)).some((x) => x.id === id)).toBe(true);
    await design.deleteTemplate(t.ctx, id);
    expect((await design.listTemplates(t.ctx)).some((x) => x.id === id)).toBe(false);
  });

  it('saves, lists and deletes blocks, rejecting a malformed one', async () => {
    const { id } = await design.saveBlock(t.ctx, { name: 'Promo button', block: { ...newBlock('button'), label: 'Shop' } });
    expect((await design.listBlocks(t.ctx)).map((b) => b.name)).toContain('Promo button');
    expect(await design.listBlocks(other.ctx)).toEqual([]);
    await expect(design.saveBlock(t.ctx, { name: 'x', block: { type: 'wat' } })).rejects.toThrow();
    await design.deleteBlock(t.ctx, id);
    expect(await design.listBlocks(t.ctx)).toEqual([]);
  });

  it('imports HTML, reporting what was removed, and runs the spam check', () => {
    const r = design.importHtml({ html: '<p onclick="x()">Hi</p><script>1</script><form></form>' });
    expect(r.html).toBe('<p>Hi</p>');
    expect(r.removed).toEqual(expect.arrayContaining(['scripts', 'forms', 'event handlers']));
    const s = design.spamCheck({ subject: 'FREE!!! ACT NOW', bodyHtml: '<img src="x">' });
    expect(s.rating).toBe('bad');
    expect(design.render({ design: emptyDesign(), preheader: 'p' }).html).toContain('data-preheader');
  });

  it('previews as a sample or a real contact, and sends a test only to the signed-in member', async () => {
    const vip = await person({ first: 'Vee', city: 'Lagos' });
    const body = wrapDynamic('<p>Lagos only</p>', { kind: 'field', field: 'person.city', op: 'eq', value: 'Lagos' }) + '<p>Hi {{person.name.firstName|there}}</p>';
    const sample = await svc.preview(t.ctx, { subject: 'Hi {{person.name.firstName}}', bodyHtml: body });
    expect(sample.subject).toBe('Hi Ngozi');
    expect(sample.html).toContain('Lagos only'); // sample shows every block
    const real = await svc.preview(t.ctx, { subject: 's', bodyHtml: body, personId: vip.id });
    expect(real.html).toContain('Lagos only');
    expect(real.html).toContain('Hi Vee');
    // `{{firstName}}` works for people as it does for list members.
    expect((await svc.preview(t.ctx, { subject: 'Hi {{firstName|there}} {{lastName}}', bodyHtml: '<p>x</p>', personId: vip.id })).subject).toMatch(/^Hi Vee /);
    expect((await svc.preview(t.ctx, { subject: 'Hi {{firstName|there}}', bodyHtml: '<p>x</p>' })).subject).toBe('Hi Ngozi');
    const abuja = await person({ first: 'Pat', city: 'Abuja' });
    expect((await svc.preview(t.ctx, { subject: 's', bodyHtml: body, personId: abuja.id })).html).not.toContain('Lagos only');
    mailer.sent.length = 0;
    const r = await svc.testSend(t.ctx, { subject: 'Hello', bodyHtml: body, fromEmail: 'news@mail.acme.com' });
    expect(r.to).toMatch(/^camp-auth-.*@example\.com$/);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toBe('[Test] Hello');
  });
});

describe('A/B variable list', () => {
  it('offers the email variables, and keeps them out of WhatsApp and SMS tests', () => {
    expect(AB_VARIABLES).toEqual(expect.arrayContaining(['body', 'send_time', 'subject', 'preheader', 'from_name', 'content']));
    const base = { name: 'T', channel: 'sms', segmentId: '8f1c2a52-0c6a-4a35-9a6a-1c3f6a2f9b11', variants: [{ name: 'A', body: 'a' }, { name: 'B', body: 'b' }] };
    expect(AbExperimentInput.safeParse({ ...base, variable: 'body' }).success).toBe(true);
    expect(AbExperimentInput.safeParse({ ...base, variable: 'subject' }).success).toBe(false);
  });
});
