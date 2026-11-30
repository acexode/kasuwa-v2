import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row, rows } from '../../src/core/db/db.service';
import { FakeImapServer, FakeSmtpServer } from '../support/fake-mail';
import { createHarness, type TenantFixture } from '../support/harness';
import { MessagesService } from '../../src/modules/messaging/messages.service';

const h = createHarness();
const imap = new FakeImapServer();
const smtp = new FakeSmtpServer(imap);
let t: TenantFixture;
let accountId: string;
let personId: string;

beforeAll(async () => {
  await imap.start();
  await smtp.start();
  imap.users.set('me@my.io', 'pw');
  smtp.users.set('me@my.io', 'pw');
  t = await h.tenant('composer');
  const acct = await h.accounts.connectImap(t.ctx, {
    imap: { host: '127.0.0.1', port: imap.port, secure: false, user: 'me@my.io', pass: 'pw' },
    smtp: { host: '127.0.0.1', port: smtp.port, secure: false, user: 'me@my.io', pass: 'pw' },
  });
  accountId = acct.id;
  await h.accounts.setAliases(t.ctx, accountId, ['sales@my.io']);
  personId = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name, emails) values (${t.tenantId}, '{"firstName":"Ada","lastName":"L"}', '{"primaryEmail":"ada@acme.com","additionalEmails":[]}') returning id`)))!.id;
});

afterAll(async () => {
  await imap.stop();
  await smtp.stop();
  await h.db.onApplicationShutdown();
});

describe('composer', () => {
  it('sends over SMTP with merge fields, tracking and attachments, then persists and links', async () => {
    const out = await h.composer.send(t.ctx, {
      accountId, to: ['ada@acme.com'], subject: 'Hello {{person.name.firstName}}',
      html: '<p>Hi {{person.name.firstName | there}}, see <a href="https://acme.com/pricing?a=1">pricing</a></p>',
      mergeContext: { person: { name: { firstName: 'Ada' } } }, trackOpens: true, trackClicks: true,
      attachments: [{ filename: 'a.txt', contentType: 'text/plain', contentBase64: Buffer.from('hello').toString('base64') }],
    });
    expect(out.status).toBe('sent');
    const mail = await smtp.lastParsed();
    expect(mail.subject).toBe('Hello Ada');
    expect(mail.attachments[0]!.filename).toBe('a.txt');
    const html = String(mail.html);
    expect(html).toContain('http://track.test/api/v1/t/c/');
    expect(html).toContain('/api/v1/t/o/');
    expect(html).not.toContain('https://acme.com/pricing');

    const msg = await h.q(t, (tx) => row<{ id: string; has_attachments: boolean }>(tx, sql`select id, has_attachments from message where id = ${out.messageId}`));
    expect(msg!.has_attachments).toBe(true);
    const links = await h.q(t, (tx) => rows(tx, sql`select 1 from message_record_link where message_id = ${out.messageId} and object = 'person' and record_id = ${personId}`));
    expect(links).toHaveLength(1);

    // click through: records and redirects; bot hits are flagged, not counted
    const code = /\/t\/c\/([\w-]+)/.exec(html)![1]!;
    const click = await h.tracking.record('click', code, 'Mozilla/5.0 Chrome/120');
    expect(click.target).toBe('https://acme.com/pricing?a=1');
    await h.tracking.record('click', code, 'Proofpoint-scanner bot');
    const pix = /\/t\/o\/([\w-]+)\.gif/.exec(html)![1]!;
    await h.tracking.record('open', pix, 'Mozilla/5.0 Chrome/120');
    await h.tracking.record('open', pix, 'GoogleImageProxy');
    const stats = await h.q(t, (tx) => h.tracking.stats(tx, t.tenantId, out.messageId!));
    expect(stats).toEqual({ opens: 1, clicks: 1, botEvents: 2 });
  });

  it('threads replies using In-Reply-To / References', async () => {
    const first = await h.composer.send(t.ctx, { accountId, to: ['ada@acme.com'], subject: 'Thread', html: '<p>one</p>' });
    const second = await h.composer.send(t.ctx, { accountId, to: ['ada@acme.com'], subject: 'Re: Thread', html: '<p>two</p>', replyToMessageId: first.messageId });
    const mail = await smtp.lastParsed();
    const firstHeader = (await h.q(t, (tx) => row<{ header_message_id: string }>(tx, sql`select header_message_id from message where id = ${first.messageId}`)))!.header_message_id;
    expect(mail.inReplyTo).toBe(`<${firstHeader}>`);
    const threads = await h.q(t, (tx) => rows<{ thread_id: string }>(tx, sql`select thread_id from message where id in (${first.messageId}, ${second.messageId})`));
    expect(new Set(threads.map((x) => x.thread_id)).size).toBe(1);
  });

  it('sends from an alias only, and validates recipients', async () => {
    await h.composer.send(t.ctx, { accountId, from: 'sales@my.io', to: ['ada@acme.com'], subject: 'Alias', html: 'x' });
    expect((await smtp.lastParsed()).from?.value[0]?.address).toBe('sales@my.io');
    await expect(h.composer.send(t.ctx, { accountId, from: 'ceo@other.com', to: ['ada@acme.com'], subject: 'x', html: 'x' })).rejects.toThrow(/not an address/);
    await expect(h.composer.send(t.ctx, { accountId, to: ['not-an-email'], subject: 'x', html: 'x' })).rejects.toThrow(/Invalid recipient/);
  });

  it('saves drafts and sends scheduled mail when due', async () => {
    const d = await h.composer.saveDraft(t.ctx, { accountId, to: ['ada@acme.com'], subject: 'Draft', html: 'd' });
    expect((await h.composer.listDrafts(t.ctx)).map((x) => x.id)).toContain(d.id);
    const before = smtp.received.length;
    const s = await h.composer.send(t.ctx, { accountId, to: ['ada@acme.com'], subject: 'Later', html: 'l', scheduleAt: new Date(Date.now() + 3600_000).toISOString() });
    expect(s.status).toBe('scheduled');
    expect(await h.composer.dispatchDue(t.tenantId)).toEqual({ sent: 0, failed: 0 });
    await h.exec(t, sql`update outbound_email set scheduled_at = now() - interval '1 minute' where id = ${s.outboundId}`);
    expect(await h.composer.dispatchDue(t.tenantId)).toEqual({ sent: 1, failed: 0 });
    expect(smtp.received.length).toBe(before + 1);
    const st = await h.q(t, (tx) => row<{ status: string }>(tx, sql`select status from outbound_email where id = ${s.outboundId}`));
    expect(st!.status).toBe('sent');
  });

  it('enforces channel visibility on read', async () => {
    const other = await h.extraMember(t, 'viewer');
    const msgs = new MessagesService(h.db);
    const sent = await h.composer.send(t.ctx, { accountId, to: ['ada@acme.com'], subject: 'Secret plan', html: '<p>body</p>', links: [{ object: 'person', recordId: personId }] });
    const levels: [string, boolean, boolean][] = [['metadata', false, false], ['subject', true, false], ['share_everything', true, true]];
    for (const [vis, hasSubject, hasBody] of levels) {
      await h.exec(t, sql`update message_channel set visibility = ${vis} where connected_account_id = ${accountId}`);
      const seen = (await msgs.forRecord(other.ctx, 'person', personId)).find((m) => m.id === sent.messageId)!;
      expect(seen.subject !== undefined, `${vis} subject`).toBe(hasSubject);
      expect(seen.bodyText !== undefined, `${vis} body`).toBe(hasBody);
      expect(seen.participants.length).toBeGreaterThan(0);
      const own = (await msgs.forRecord(t.ctx, 'person', personId)).find((m) => m.id === sent.messageId)!;
      expect(own.bodyText).toBeDefined();
    }
  });
});
