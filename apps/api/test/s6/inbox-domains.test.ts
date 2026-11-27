import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTransport } from 'nodemailer';
import { sql } from 'drizzle-orm';
import { row, rows } from '../../src/core/db/db.service';
import { createHarness, type TenantFixture } from '../support/harness';
import { rfc822 } from '../support/fake-mail';
import { LogDriver, ResendDriver, SesDriver, signV4, type DnsResolver, type DnsRecord } from '../../src/modules/messaging/sending-domains/drivers';
import { SendingDomainsService } from '../../src/modules/messaging/sending-domains/sending-domains.service';
import { parseResendInbound, parseSesInbound, SharedInboxService } from '../../src/modules/messaging/shared-inbox.service';
import { MessagesService } from '../../src/modules/messaging/messages.service';
import { LogMailer } from '../../src/modules/messaging/mailer/mailer';

const h = createHarness();
let t: TenantFixture;
beforeAll(async () => {
  t = await h.tenant('inbox');
});
afterAll(() => h.db.onApplicationShutdown());

class FakeDns implements DnsResolver {
  txts = new Map<string, string[]>();
  mxs = new Map<string, { exchange: string; priority: number }[]>();
  async txt(host: string) { return this.txts.get(host) ?? []; }
  async cname() { return []; }
  async mx(host: string) { return this.mxs.get(host) ?? []; }
}

describe('sending domains', () => {
  it('generates DKIM/SPF/MAIL-FROM/DMARC records, then verifies against DNS via the cron', async () => {
    const dns = new FakeDns();
    const svc = new SendingDomainsService(h.db, h.box, { log: new LogDriver(dns) });
    const d = await svc.create(t.ctx, 'Mail.Acme.com');
    expect(d.domain).toBe('mail.acme.com');
    expect(d.records.map((r) => r.purpose).sort()).toEqual(['dkim', 'dmarc', 'mail_from', 'spf']);
    const dkim = d.records.find((r) => r.purpose === 'dkim')!;
    expect(dkim.host).toBe(`${d.dkim_selector}._domainkey.mail.acme.com`);
    expect(dkim.value).toMatch(/^v=DKIM1; k=rsa; p=/);
    const keyRow = await h.q(t, (tx) => row<{ dkim_private_key_enc: string }>(tx, sql`select dkim_private_key_enc from sending_domain where id = ${d.id}`));
    expect(keyRow!.dkim_private_key_enc).not.toContain('PRIVATE KEY');
    expect(h.box.decrypt(keyRow!.dkim_private_key_enc)).toContain('PRIVATE KEY');

    expect(await svc.canSendFrom(t.ctx, 'a@mail.acme.com')).toBe(false);
    expect(await svc.verifyPending(t.tenantId)).toEqual({ checked: 1, verified: 0 });
    // publish all required records
    for (const r of d.records as DnsRecord[]) {
      if (r.type === 'TXT') dns.txts.set(r.host, [...(dns.txts.get(r.host) ?? []), r.value]);
      else dns.mxs.set(r.host, [{ exchange: r.value, priority: r.priority ?? 10 }]);
    }
    expect(await svc.verifyPending(t.tenantId)).toEqual({ checked: 1, verified: 1 });
    expect(await svc.canSendFrom(t.ctx, 'a@mail.acme.com')).toBe(true);
    expect(await svc.canSendFrom(t.ctx, 'a@other.com')).toBe(false);
    expect((await svc.list(t.ctx))[0]!.status).toBe('verified');
    await expect(svc.create(t.ctx, 'not a domain')).rejects.toThrow(/Invalid domain/);
  });

  it('Resend driver maps provider records and verification status (fixtures)', async () => {
    const records = [
      { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=abc', status: 'verified' },
      { record: 'SPF', name: 'send', type: 'MX', value: 'feedback-smtp.resend.com', priority: 10, status: 'pending' },
    ];
    const fetchFn = async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/domains')) return new Response(JSON.stringify({ id: 'dom1', records }));
      if (url.endsWith('/verify')) return new Response('{}');
      return new Response(JSON.stringify({ status: 'verified', records: records.map((r) => ({ ...r, status: 'verified' })) }));
    };
    const d = new ResendDriver('key', fetchFn);
    const reg = await d.register('acme.com');
    expect(reg.providerId).toBe('dom1');
    expect(reg.records[0]).toMatchObject({ host: 'resend._domainkey.acme.com', purpose: 'dkim' });
    expect(reg.records.some((r) => r.purpose === 'dmarc')).toBe(true);
    const v = await d.verify('acme.com', 's', reg.records, 'dom1');
    expect(v.status).toBe('verified');
  });

  it('SES driver registers an identity with signed requests and parses DKIM tokens (fixtures)', async () => {
    const calls: { url: string; auth: string }[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: (init?.headers as Record<string, string>).authorization! });
      if (init?.method === 'POST') return new Response(JSON.stringify({ DkimAttributes: { Tokens: ['t1', 't2', 't3'] } }));
      if (init?.method === 'PUT') return new Response('{}');
      return new Response(JSON.stringify({ VerifiedForSendingStatus: false, DkimAttributes: { Status: 'PENDING' } }));
    };
    const d = new SesDriver({ region: 'eu-west-1', accessKey: 'AK', secretKey: 'SK' }, fetchFn, new FakeDns());
    const reg = await d.register('acme.com');
    expect(reg.records.filter((r) => r.type === 'CNAME').map((r) => r.value)).toEqual(['t1.dkim.amazonses.com', 't2.dkim.amazonses.com', 't3.dkim.amazonses.com']);
    expect(calls[0]!.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/eu-west-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect((await d.verify('acme.com', 's', reg.records)).status).toBe('pending');
  });

  it('signV4 is deterministic for a fixed clock', () => {
    const args = { method: 'POST', host: 'email.us-east-1.amazonaws.com', path: '/v2/email/identities', body: '{}', region: 'us-east-1', accessKey: 'AK', secretKey: 'SK', now: new Date('2026-01-01T00:00:00Z') };
    expect(signV4(args).authorization).toBe(signV4(args).authorization);
    expect(signV4(args)['x-amz-date']).toBe('20260101T000000Z');
  });
});

describe('shared inbox', () => {
  it('receives mail via the inbound SMTP listener, threads it, creates contacts, and shows full visibility to the team', async () => {
    const svc = new SharedInboxService(h.db, h.importer, 'inbound.test');
    const box = await svc.create(t.ctx, { teamAddress: 'Support@Acme.com' });
    expect(box.inboundAddress).toMatch(/^inbox-[0-9a-f]{10}@inbound\.test$/);
    const listener = await svc.startSmtpListener(0);
    try {
      const tr = createTransport({ host: '127.0.0.1', port: listener.port, secure: false, tls: { rejectUnauthorized: false }, ignoreTLS: true });
      await tr.sendMail({ from: 'Cust <cust@bigco.com>', to: box.inboundAddress, subject: 'Help!', text: 'Printer is on fire', messageId: '<c1@bigco.com>' });
      await tr.sendMail({ from: 'cust@bigco.com', to: box.inboundAddress, subject: 'Re: Help!', text: 'Still burning', messageId: '<c2@bigco.com>', inReplyTo: '<c1@bigco.com>', references: ['<c1@bigco.com>'] });
      // unknown recipient is rejected at RCPT time
      await expect(tr.sendMail({ from: 'x@y.com', to: 'nobody@inbound.test', subject: 's', text: 't' })).rejects.toThrow(/550|Mailbox unavailable/);
      tr.close();
    } finally {
      await listener.stop();
    }
    const viewer = await h.extraMember(t, 'agent');
    const inbox = await new MessagesService(h.db).channelInbox(viewer.ctx, box.channelId);
    expect(inbox).toHaveLength(2);
    expect(inbox.every((m) => m.visibility === 'share_everything' && m.bodyText)).toBe(true);
    expect(new Set(inbox.map((m) => m.threadId)).size).toBe(1);
    const person = await h.q(t, (tx) => rows(tx, sql`select 1 from person where emails->>'primaryEmail' = 'cust@bigco.com'`));
    expect(person).toHaveLength(1);
  });

  it('accepts SES (SNS) and Resend inbound webhook payloads and dedupes by Message-ID', async () => {
    const svc = new SharedInboxService(h.db, h.importer, 'inbound.test');
    const box = await svc.create(t.ctx, { teamAddress: 'sales@acme.com' });
    const raw = rfc822({ from: 'lead@prospect.io', to: box.inboundAddress, subject: 'Pricing?', body: 'How much', messageId: 'ses1@prospect' });
    const sns = { Message: JSON.stringify({ content: raw, mail: { destination: [box.inboundAddress] } }) };
    expect(await svc.ingestPayload(parseSesInbound, sns)).toEqual({ delivered: 1, ignored: 0 });
    expect(await svc.ingestPayload(parseSesInbound, sns)).toEqual({ delivered: 0, ignored: 1 }); // duplicate
    const resend = { type: 'email.received', data: { from: 'Lead <lead2@prospect.io>', to: [box.inboundAddress], subject: 'Demo', text: 'Book a demo', message_id: '<rs1@prospect>' } };
    expect(await svc.ingestPayload(parseResendInbound, resend)).toEqual({ delivered: 1, ignored: 0 });
    const msgs = await new MessagesService(h.db).channelInbox(t.ctx, box.channelId);
    expect(msgs.map((m) => m.subject).sort()).toEqual(['Demo', 'Pricing?']);
  });

  it('replies from the shared inbox through the platform Mailer and persists the reply', async () => {
    const svc = new SharedInboxService(h.db, h.importer, 'inbound.test');
    const box = await svc.create(t.ctx, { teamAddress: 'help@acme.com' });
    const mailer = new LogMailer();
    h.factory.mailer = mailer;
    const out = await h.composer.send(t.ctx, { accountId: box.accountId, to: ['cust@bigco.com'], subject: 'Re: Help', html: '<p>On it</p>' });
    expect(out.status).toBe('sent');
    expect(mailer.sent[0]).toMatchObject({ from: 'help@acme.com', subject: 'Re: Help' });
    const m = await new MessagesService(h.db).channelInbox(t.ctx, box.channelId);
    expect(m[0]!.direction).toBe('outgoing');
  });
});
