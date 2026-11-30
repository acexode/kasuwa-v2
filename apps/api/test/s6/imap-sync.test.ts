import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row, rows } from '../../src/core/db/db.service';
import { FakeImapServer, FakeSmtpServer, rfc822 } from '../support/fake-mail';
import { createHarness, type TenantFixture } from '../support/harness';
import type { ImapSmtpParams } from '../../src/modules/messaging/sync/imap.driver';
import { BlocklistService } from '../../src/modules/messaging/blocklist.service';
import { MessagesService } from '../../src/modules/messaging/messages.service';

const h = createHarness();
const imap = new FakeImapServer();
const smtp = new FakeSmtpServer(imap);
let t: TenantFixture;
let params: ImapSmtpParams;
let channelId: string;
let accountId: string;

beforeAll(async () => {
  await imap.start();
  await smtp.start();
  imap.users.set('me@my.io', 'pw');
  smtp.users.set('me@my.io', 'pw');
  params = {
    imap: { host: '127.0.0.1', port: imap.port, secure: false, user: 'me@my.io', pass: 'pw' },
    smtp: { host: '127.0.0.1', port: smtp.port, secure: false, user: 'me@my.io', pass: 'pw' },
  };
  t = await h.tenant('imap');
});

afterAll(async () => {
  await imap.stop();
  await smtp.stop();
  await h.db.onApplicationShutdown();
});

describe('IMAP connect + sync end to end', () => {
  it('rejects bad credentials without storing the account', async () => {
    const bad = { ...params, imap: { ...params.imap, pass: 'wrong' } };
    const test = await h.accounts.testImap(bad);
    expect(test).toMatchObject({ ok: false, auth: true });
    await expect(h.accounts.connectImap(t.ctx, bad)).rejects.toThrow();
    expect(await h.accounts.list(t.ctx)).toHaveLength(0);
  });

  it('connects, encrypts credentials and creates a channel', async () => {
    const acct = await h.accounts.connectImap(t.ctx, params);
    accountId = acct.id;
    expect(acct.handle).toBe('me@my.io');
    expect(JSON.stringify(acct)).not.toContain('pw');
    const raw = await h.q(t, (tx) => row<{ connection_params_enc: string }>(tx, sql`select connection_params_enc from connected_account where id = ${acct.id}`));
    expect(raw!.connection_params_enc).not.toContain('"pass"');
    channelId = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`select id from message_channel where connected_account_id = ${acct.id}`)))!.id;
  });

  it('syncs, threads, matches participants and auto-creates contacts + companies', async () => {
    imap.deliver(rfc822({ from: 'Ada Lovelace <ada@acme-labs.com>', to: 'me@my.io', subject: 'Plan', body: 'Hello there', messageId: 'm1@acme' }));
    imap.deliver(rfc822({ from: 'Ada Lovelace <ada@acme-labs.com>', to: 'me@my.io', subject: 'Re: Plan', body: 'Reply\r\n\r\nOn Mon, Me wrote:\r\n> Hello', messageId: 'm2@acme', inReplyTo: 'm1@acme', references: '<m1@acme>' }));
    imap.deliver(rfc822({ from: 'News <news@bulk.com>', to: 'me@my.io', subject: 'Deal', body: 'buy', extra: ['List-Unsubscribe: <mailto:x@y>'] }));
    imap.deliver(rfc822({ from: 'pal@gmail.com', to: 'me@my.io', subject: 'Hey', body: 'personal' }));

    const r = await h.sync.syncChannel(t.ctx, channelId);
    expect(r, r.error).toMatchObject({ status: 'synced', imported: 2, skipped: 2 });

    const msgs = await h.q(t, (tx) => rows<{ thread_id: string; body_text: string }>(tx, sql`select thread_id, body_text from message order by sent_at, created_at`));
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.thread_id).toBe(msgs[1]!.thread_id);
    expect(msgs[1]!.body_text).toBe('Reply');

    const person = await h.q(t, (tx) => row<{ id: string; name: { firstName: string; lastName: string }; company_id: string }>(tx, sql`select id, name, company_id from person where emails->>'primaryEmail' = 'ada@acme-labs.com'`));
    expect(person!.name).toEqual({ firstName: 'Ada', lastName: 'Lovelace' });
    const company = await h.q(t, (tx) => row<{ name: string }>(tx, sql`select name from company where id = ${person!.company_id}`));
    expect(company!.name).toBe('Acme Labs');
    const links = await h.q(t, (tx) => rows(tx, sql`select 1 from message_record_link where object = 'person' and record_id = ${person!.id}`));
    expect(links).toHaveLength(2);
    const timeline = await h.q(t, (tx) => rows(tx, sql`select 1 from timeline_activity where name = 'message.linked' and target_id = ${person!.id}`));
    expect(timeline).toHaveLength(2);
    const events = await h.q(t, (tx) => row<{ n: string }>(tx, sql`select count(*)::text n from outbox_event where tenant_id = ${t.tenantId} and type = 'email.received'`));
    expect(Number(events!.n)).toBe(2);
  });

  it('is incremental and idempotent', async () => {
    const again = await h.sync.syncChannel(t.ctx, channelId);
    expect(again).toMatchObject({ status: 'synced', imported: 0, skipped: 0 });
    imap.deliver(rfc822({ from: 'ada@acme-labs.com', to: 'me@my.io', subject: 'Third', body: 'new' }));
    const third = await h.sync.syncChannel(t.ctx, channelId);
    expect(third).toMatchObject({ imported: 1 });
    const stage = await h.q(t, (tx) => row<{ sync_stage: string; sync_cursor: string }>(tx, sql`select sync_stage, sync_cursor from message_channel where id = ${channelId}`));
    expect(stage!.sync_stage).toBe('idle');
    expect(stage!.sync_cursor).toContain('INBOX');
  });

  it('writes read state back to the server', async () => {
    const msgs = new MessagesService(h.db);
    const m = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`select id from message where subject = 'Third'`)))!;
    expect(await msgs.setState(t.ctx, m.id, { isRead: true })).toBe(1);
    expect(await h.sync.pushWriteback(t.ctx, channelId)).toBe(1);
    const inbox = imap.boxes.get('INBOX')!.messages.find((x) => x.raw.includes('Subject: Third'))!;
    expect(inbox.flags.has('\\Seen')).toBe(true);
  });

  it('archives on the server (message moves to the Archive folder)', async () => {
    const msgs = new MessagesService(h.db);
    const m = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`select id from message where subject = 'Third'`)))!;
    await msgs.setState(t.ctx, m.id, { isArchived: true });
    await h.sync.pushWriteback(t.ctx, channelId);
    expect(imap.boxes.get('Archive')!.messages.some((x) => x.raw.includes('Subject: Third'))).toBe(true);
    expect(imap.boxes.get('INBOX')!.messages.some((x) => x.raw.includes('Subject: Third'))).toBe(false);
  });

  it('backs off after failures and recovers', async () => {
    imap.users.set('me@my.io', 'changed');
    const fail = await h.sync.syncChannel(t.ctx, channelId);
    expect(fail.status).toBe('failed'); // auth error -> account flagged
    const acct = await h.accounts.get(t.ctx, accountId);
    expect(acct!.auth_failed_at).not.toBeNull();
    expect((await h.sync.syncChannel(t.ctx, channelId)).status).toBe('disabled');
    imap.users.set('me@my.io', 'pw');
  });

  it('blocklist add cleans up imported data', async () => {
    await h.exec(t, sql`update connected_account set auth_failed_at = null`);
    await h.exec(t, sql`update message_channel set sync_stage = 'pending', sync_cursor = null`);
    const bl = new BlocklistService(h.db);
    const before = await h.q(t, (tx) => rows(tx, sql`select 1 from message`));
    expect(before.length).toBeGreaterThan(0);
    const res = await bl.add(t.ctx, { value: 'acme-labs.com', scope: 'member' });
    expect(res.removedMessages).toBeGreaterThan(0);
    expect(await h.q(t, (tx) => rows(tx, sql`select 1 from message`))).toHaveLength(0);
    // blocked domain is skipped on resync
    const r = await h.sync.syncChannel(t.ctx, channelId);
    expect(r.imported).toBe(0);
  });
});
