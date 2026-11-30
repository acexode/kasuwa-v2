import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../src/core/db/db.service';
import { CampaignsService } from '../../src/modules/campaigns/campaigns.service';
import { LogMailer, MAILER } from '../../src/modules/messaging/mailer/mailer';
import { systemContext } from '../../src/core/request-context/request-context';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../helpers/app';
import { FakeImapServer, FakeSmtpServer, rfc822 } from '../support/fake-mail';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
const imap = new FakeImapServer();
const smtp = new FakeSmtpServer(imap);
let accountId = '';
let channelId = '';
let mailer: LogMailer;

const params = () => ({
  imap: { host: '127.0.0.1', port: imap.port, secure: false, user: 'me@my.io', pass: 'pw' },
  smtp: { host: '127.0.0.1', port: smtp.port, secure: false, user: 'me@my.io', pass: 'pw' },
});

beforeAll(async () => {
  process.env.MAIL_WEBHOOK_SECRET = 'whsec';
  await imap.start();
  await smtp.start();
  imap.users.set('me@my.io', 'pw');
  smtp.users.set('me@my.io', 'pw');
  app = await startApp();
  mailer = app.get(MAILER) as LogMailer;
  a = await signup(app, 'Alpha');
  b = await signup(app, 'Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
});

afterAll(async () => {
  await app?.close();
  await imap.stop();
  await smtp.stop();
});

describe('email HTTP API', () => {
  it('requires auth', async () => {
    await request(app.getHttpServer()).get('/api/v1/connected-accounts').expect(401);
    await request(app.getHttpServer()).post('/api/v1/messages/send').send({}).expect(401);
  });

  it('tests and connects an IMAP account, rejecting bad credentials with a problem response', async () => {
    const bad = await A.post('/connected-accounts/imap/test', { params: { ...params(), imap: { ...params().imap, pass: 'nope' } } });
    expect(bad.body.data).toMatchObject({ ok: false, auth: true });
    const ok = await A.post('/connected-accounts/imap/test', { params: params() });
    expect(ok.body.data).toMatchObject({ ok: true });
    const invalid = await A.post('/connected-accounts/imap', { params: { imap: {} } });
    expect(invalid.status).toBe(400);
    expect(invalid.headers['content-type']).toContain('problem+json');
    const res = await A.post('/connected-accounts/imap', { params: params() });
    expect(res.status).toBe(201);
    accountId = res.body.data.id;
    expect(JSON.stringify(res.body)).not.toContain('"pw"');
    const channels = await A.get('/message-channels');
    channelId = channels.body.data[0].id;
    expect(channels.body.data[0]).toMatchObject({ handle: 'me@my.io', visibility: 'share_everything' });
  });

  it('tenant-scoped accounts need the CONNECTED_ACCOUNTS flag (members without it are refused)', async () => {
    const m = await addMember(app, a, { role: 'Member' });
    const r = await api(app, m.token, a.slug).post('/connected-accounts/imap', { params: params(), scope: 'tenant' });
    expect(r.status).toBe(403);
    const ok = await api(app, m.token, a.slug).post('/connected-accounts/imap', { params: params(), scope: 'user' });
    expect(ok.status).toBe(201);
  });

  it('syncs, exposes record messages with visibility, and sends from the composer', async () => {
    imap.deliver(rfc822({ from: 'Ada <ada@acme-labs.com>', to: 'me@my.io', subject: 'Hello from Ada', body: 'Plan attached', messageId: 'h1@acme' }));
    const sync = await A.post(`/message-channels/${channelId}/sync`);
    expect(sync.body.data).toMatchObject({ status: 'synced', imported: 1 });
    await drainEvents(app);

    const dbs = app.get(DbService);
    const person = await dbs.withTenantTx(systemContext(a.tenantId), (tx) => row<{ id: string }>(tx, sql`select id from person where emails->>'primaryEmail' = 'ada@acme-labs.com'`));
    expect(person).toBeDefined();
    const list = await A.get(`/records/person/${person!.id}/messages`);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ subject: 'Hello from Ada', bodyText: 'Plan attached', direction: 'incoming' });
    const thread = await A.get(`/message-threads/${list.body.data[0].threadId}`);
    expect(thread.body.data).toHaveLength(1);

    const sent = await A.post('/messages/send', { accountId, to: ['ada@acme-labs.com'], subject: 'Re: Hello', html: '<p>Thanks</p>', replyToMessageId: list.body.data[0].id, trackOpens: true });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.data.status).toBe('sent');
    expect(smtp.received.at(-1)!.raw).toContain('In-Reply-To: <h1@acme>');
    expect((await A.get(`/message-threads/${list.body.data[0].threadId}`)).body.data).toHaveLength(2);

    const read = await A.patch(`/messages/${list.body.data[0].id}/state`, { isRead: true });
    expect(read.body.data.updated).toBe(1);
    const noRecipients = await A.post('/messages/send', { accountId, to: [], subject: 'x', html: 'x' });
    expect(noRecipients.status).toBe(400);
  });

  it('tracking pixel and click redirect are public; bots are not counted', async () => {
    const sent = await A.post('/messages/send', { accountId, to: ['ada@acme-labs.com'], subject: 'Track', html: '<a href="https://example.com/p">x</a>', trackOpens: true, trackClicks: true });
    const html = String((await (await import('mailparser')).simpleParser(smtp.received.at(-1)!.raw)).html);
    const pixel = /\/api\/v1\/t\/o\/([\w-]+\.gif)/.exec(html)![0]!;
    const click = /\/api\/v1\/t\/c\/([\w-]+)/.exec(html)![0]!;
    const gif = await request(app.getHttpServer()).get(pixel.replace('http://localhost:4100', '')).set('User-Agent', 'Mozilla/5.0 Chrome/120');
    expect(gif.status).toBe(200);
    expect(gif.headers['content-type']).toBe('image/gif');
    const red = await request(app.getHttpServer()).get(click).set('User-Agent', 'Mozilla/5.0 Chrome/120').redirects(0);
    expect(red.status).toBe(302);
    expect(red.headers.location).toBe('https://example.com/p');
    await request(app.getHttpServer()).get('/api/v1/t/c/unknown-code').expect(404);
    const stats = await A.get(`/messages/${sent.body.data.messageId}/tracking`);
    expect(stats.body.data).toMatchObject({ opens: 1, clicks: 1 });
  });

  it('manages blocklist, templates, drafts and sending domains', async () => {
    expect((await A.post('/email-blocklist', { value: 'spam.com' })).body.data.entry).toMatchObject({ kind: 'domain', value: 'spam.com' });
    expect((await A.get('/email-blocklist')).body.data).toHaveLength(1);
    const tpl = await A.post('/email-templates', { name: 'Intro', subject: 'Hi {{person.name.firstName | there}}', bodyHtml: '<p>Hello {{person.name.firstName}}</p>' });
    const rendered = await A.post(`/email-templates/${tpl.body.data.id}/render`, { mergeContext: { person: { name: { firstName: 'Ada' } } } });
    expect(rendered.body.data).toEqual({ subject: 'Hi Ada', html: '<p>Hello Ada</p>' });
    const draft = await A.post('/email-drafts', { accountId, to: ['x@y.com'], subject: 'D', html: 'd' });
    expect((await A.get('/email-drafts')).body.data.map((d: { id: string }) => d.id)).toContain(draft.body.data.id);
    const dom = await A.post('/sending-domains', { domain: 'mail.alpha.com' });
    expect(dom.status).toBe(201);
    expect(dom.body.data.records.length).toBe(4);
    const member = await addMember(app, a, { role: 'Member' });
    expect((await api(app, member.token, a.slug).post('/sending-domains', { domain: 'x.example.com' })).status).toBe(403);
  });

  it('campaign lifecycle over HTTP, with public unsubscribe (preferences, change, one-click)', async () => {
    const list = await A.post('/campaigns/lists', { name: 'News' });
    const added = await A.post(`/campaigns/lists/${list.body.data.id}/members`, { members: [{ email: 'r1@x.com', mergeData: { first: 'R1' } }, { email: 'r2@x.com' }, { email: 'bad' }] });
    expect(added.body.data).toMatchObject({ added: 2, invalid: ['bad'] });
    // Mail only goes out from a verified domain once one is registered (DNS can't be checked here, so mark it verified).
    await app.get(DbService).withTenantTx(systemContext(a.tenantId), (tx) => tx.execute(sql`update sending_domain set status = 'verified' where domain = 'mail.alpha.com'`));
    const topic = await A.post('/campaigns/topics', { name: 'Newsletter' });
    const c = await A.post('/campaigns', { name: 'Nov', subject: 'Hi {{first | friend}}', bodyHtml: '<p>News</p>', fromEmail: 'news@mail.alpha.com', listId: list.body.data.id, topicId: topic.body.data.id });
    expect(c.status).toBe(201);
    const sched = await A.post(`/campaigns/${c.body.data.id}/schedule`, {});
    expect(sched.body.data).toMatchObject({ status: 'sending', recipients: 2 });
    mailer.sent.length = 0;
    const camp = app.get(CampaignsService);
    expect(await camp.sendTick(a.tenantId)).toMatchObject({ sent: 2, completed: 1 });
    expect(mailer.sent.map((m) => m.subject).sort()).toEqual(['Hi R1', 'Hi friend']);
    const token = /unsubscribe\/([^>,\s]+)/.exec(mailer.sent[0]!.headers!['List-Unsubscribe']!)![1]!;

    const prefs = await request(app.getHttpServer()).get(`/api/v1/public/unsubscribe/${token}`).expect(200);
    expect(prefs.body.data.topics[0]).toMatchObject({ name: 'Newsletter', subscribed: true });
    await request(app.getHttpServer()).post(`/api/v1/public/unsubscribe/${token}/one-click`).type('form').send('List-Unsubscribe=One-Click').expect(200);
    const after = await request(app.getHttpServer()).get(`/api/v1/public/unsubscribe/${token}`);
    expect(after.body.data.topics[0].subscribed).toBe(false);
    await request(app.getHttpServer()).post(`/api/v1/public/unsubscribe/${token}`).send({ action: 'resubscribe', topicId: topic.body.data.id }).expect(201);
    expect((await request(app.getHttpServer()).get(`/api/v1/public/unsubscribe/${token}`)).body.data.topics[0].subscribed).toBe(true);
    await request(app.getHttpServer()).get('/api/v1/public/unsubscribe/forged.token').expect(400);

    const stats = await A.get(`/campaigns/${c.body.data.id}`);
    expect(stats.body.data.stats).toMatchObject({ recipients: 2, sent: 2, unsubscribed: 1 });
  });

  it('webhooks require the shared secret; bounce feedback suppresses', async () => {
    await request(app.getHttpServer()).post('/api/v1/webhooks/mail/ses-feedback').send({}).expect(401);
    const dbs = app.get(DbService);
    const d = await dbs.withTenantTx(systemContext(a.tenantId), (tx) => row<{ provider_message_id: string; email: string }>(tx, sql`select provider_message_id, email from campaign_delivery where status = 'sent' limit 1`));
    const body = { Message: JSON.stringify({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent' }, mail: { messageId: d!.provider_message_id } }) };
    const r = await request(app.getHttpServer()).post('/api/v1/webhooks/mail/ses-feedback?secret=whsec').send(body).expect(200);
    expect(r.body.data.applied).toBe(1);
    const sup = await A.get('/campaigns/suppressions');
    expect(sup.body.data.map((s: { email: string }) => s.email)).toContain(d!.email);
    // Graph validation handshake echoes the token without a secret
    const g = await request(app.getHttpServer()).post('/api/v1/webhooks/mail/graph?validationToken=abc123').send({});
    expect(g.text).toBe('abc123');
  });

  it('booking pages: admin CRUD, public slots and booking', async () => {
    const page = await A.post('/booking-pages', {
      slug: 'intro', title: 'Intro call', hostEmail: 'host@alpha.com', timeZone: 'Africa/Lagos', minNoticeMinutes: 0, availability: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '17:00' })),
    });
    expect(page.status).toBe(201);
    expect((await A.post('/booking-pages', { slug: 'bad', title: 'x', hostEmail: 'h@x.com', availability: [{ day: 1, start: '10:00', end: '09:00' }] })).status).toBe(400);
    const pub = await request(app.getHttpServer()).get(`/api/v1/public/booking/${a.slug}/intro`).expect(200);
    expect(pub.body.data.title).toBe('Intro call');
    const from = new Date(Date.now() + 86400000).toISOString();
    const slots = await request(app.getHttpServer()).get(`/api/v1/public/booking/${a.slug}/intro/slots?from=${from}&to=${new Date(Date.now() + 3 * 86400000).toISOString()}`).expect(200);
    expect(slots.body.data.length).toBeGreaterThan(5);
    mailer.sent.length = 0;
    const book = await request(app.getHttpServer()).post(`/api/v1/public/booking/${a.slug}/intro/book`).send({ name: 'Grace', email: 'grace@navy.org', startsAt: slots.body.data[0].start }).expect(201);
    expect(book.body.data.bookingId).toBeTruthy();
    expect(mailer.sent).toHaveLength(1);
    const again = await request(app.getHttpServer()).post(`/api/v1/public/booking/${a.slug}/intro/book`).send({ name: 'Other', email: 'o@x.com', startsAt: slots.body.data[0].start });
    expect(again.status).toBe(409);
    await request(app.getHttpServer()).get(`/api/v1/public/booking/${a.slug}/nope`).expect(404);
    expect((await A.get(`/booking-pages/${page.body.data.id}/bookings`)).body.data).toHaveLength(1);
    const ev = await A.get(`/calendar/events?from=${from}&to=${new Date(Date.now() + 5 * 86400000).toISOString()}`);
    expect(ev.status).toBe(200);
  });
});

describe('tenant isolation (email, calendar, campaigns)', () => {
  it('tenant B cannot see or touch tenant A resources', async () => {
    expect((await B.get('/connected-accounts')).body.data).toHaveLength(0);
    expect((await B.get('/message-channels')).body.data).toHaveLength(0);
    expect((await B.get(`/message-channels/${channelId}/folders`)).status).toBe(404);
    expect((await B.patch(`/message-channels/${channelId}`, { visibility: 'metadata' })).status).toBe(404);
    expect((await B.post(`/message-channels/${channelId}/sync`)).status).toBe(404);
    expect((await B.delete(`/connected-accounts/${accountId}`)).status).toBe(404);
    expect((await B.post('/messages/send', { accountId, to: ['x@y.com'], subject: 's', html: 'h' })).status).toBe(400);
    expect((await B.get('/email-drafts')).body.data).toHaveLength(0);
    expect((await B.get('/email-templates')).body.data).toHaveLength(0);
    expect((await B.get('/email-blocklist')).body.data).toHaveLength(0);
    expect((await B.get('/sending-domains')).body.data).toHaveLength(0);
    expect((await B.get('/campaigns')).body.data).toHaveLength(0);
    expect((await B.get('/campaigns/lists')).body.data).toHaveLength(0);
    expect((await B.get('/campaigns/topics')).body.data).toHaveLength(0);
    expect((await B.get('/campaigns/suppressions')).body.data).toHaveLength(0);
    expect((await B.get('/booking-pages')).body.data).toHaveLength(0);
    expect((await B.get('/calendar/events')).body.data).toHaveLength(0);
    const campaignId = (await A.get('/campaigns')).body.data[0].id;
    expect((await B.get(`/campaigns/${campaignId}`)).status).toBe(404);
    expect((await B.post(`/campaigns/${campaignId}/schedule`, {})).status).toBe(400);
    // B's tenant slug cannot reach A's booking page
    await request(app.getHttpServer()).get(`/api/v1/public/booking/${b.slug}/intro`).expect(404);
    const dbs = app.get(DbService);
    const person = await dbs.withTenantTx(systemContext(a.tenantId), (tx) => row<{ id: string }>(tx, sql`select id from person where emails->>'primaryEmail' = 'ada@acme-labs.com'`));
    expect((await B.get(`/records/person/${person!.id}/messages`)).body.data).toHaveLength(0);
  });

  it('message visibility levels hold over HTTP for another member', async () => {
    const m = await addMember(app, a, { role: 'Member' });
    const M = api(app, m.token, a.slug);
    const dbs = app.get(DbService);
    const person = (await dbs.withTenantTx(systemContext(a.tenantId), (tx) => row<{ id: string }>(tx, sql`select id from person where emails->>'primaryEmail' = 'ada@acme-labs.com'`)))!;
    for (const [vis, subject, body] of [['metadata', false, false], ['subject', true, false], ['share_everything', true, true]] as const) {
      await A.patch(`/message-channels/${channelId}`, { visibility: vis });
      const seen = (await M.get(`/records/person/${person.id}/messages`)).body.data[0];
      expect(seen.subject !== undefined, `${vis} subject`).toBe(subject);
      expect(seen.bodyText !== undefined, `${vis} body`).toBe(body);
      expect(seen.participants.length).toBeGreaterThan(0);
    }
    // the other member cannot change the owner's channel
    expect((await M.patch(`/message-channels/${channelId}`, { visibility: 'share_everything' })).status).toBe(404);
  });
});
