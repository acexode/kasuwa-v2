import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row } from '../../src/core/db/db.service';
import { createHarness, OAUTH_CFG, type TenantFixture } from '../support/harness';
import { rfc822 } from '../support/fake-mail';
import { OAuthService } from '../../src/modules/connected-accounts/oauth';
import { GmailDriver } from '../../src/modules/messaging/sync/gmail.driver';
import { GraphDriver } from '../../src/modules/messaging/sync/graph.driver';
import { AuthError, ThrottleError } from '../../src/modules/messaging/sync/driver';
import type { FetchFn } from '../../src/modules/messaging/sync/http';

const h = createHarness();
let t: TenantFixture;

beforeAll(async () => {
  t = await h.tenant('prov');
});
afterAll(() => h.db.onApplicationShutdown());

type Call = { method: string; url: string; body?: string; auth?: string };
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });

/** Minimal route table: first matching `[method, substring]` wins. */
function fakeFetch(routes: [string, string, (c: Call) => Response][]): { fn: FetchFn; calls: Call[] } {
  const calls: Call[] = [];
  const fn: FetchFn = async (url, init) => {
    const call: Call = { method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : init?.body?.toString(), auth: (init?.headers as Record<string, string> | undefined)?.authorization };
    calls.push(call);
    const hit = routes.find(([m, u]) => m === call.method && url.includes(u));
    if (!hit) throw new Error(`Unmocked ${call.method} ${url}`);
    return hit[2](call);
  };
  return { fn, calls };
}

const rawGmail = (o: Parameters<typeof rfc822>[0]) => Buffer.from(rfc822(o)).toString('base64url');

describe('Gmail driver (fixtures)', () => {
  it('initial listing records the history id, then incremental history picks up new mail', async () => {
    const { fn, calls } = fakeFetch([
      ['GET', '/profile', () => json({ historyId: '100' })],
      ['GET', '/messages?', () => json({ messages: [{ id: 'g1', threadId: 'th1' }] })],
      ['GET', '/history?', () => json({ history: [{ messagesAdded: [{ message: { id: 'g2', labelIds: ['INBOX'] } }, { message: { id: 'g3', labelIds: ['SPAM'] } }] }], historyId: '150' })],
      ['GET', '/messages/g1', () => json({ id: 'g1', threadId: 'th1', labelIds: ['INBOX', 'UNREAD'], raw: rawGmail({ from: 'ada@acme.com', to: 'me@x.com', subject: 'Hi', body: 'yo', messageId: 'g1@acme' }) })],
      ['GET', '/messages/g2', () => json({ id: 'g2', threadId: 'th1', labelIds: ['INBOX'], raw: rawGmail({ from: 'ada@acme.com', to: 'me@x.com', subject: 'Re: Hi', body: 'again', messageId: 'g2@acme' }) })],
    ]);
    const d = new GmailDriver(async () => 'tok', fn);
    const first = await d.list(null, null, 50);
    expect(first).toMatchObject({ refs: [{ id: 'g1' }], cursor: '100' });
    const [m1] = await d.fetch(first.refs);
    expect(m1).toMatchObject({ providerThreadId: 'th1', isRead: false, subject: 'Hi' });
    const next = await d.list('100', null, 50);
    expect(next.refs.map((r) => r.id)).toEqual(['g2']); // g3 is spam
    expect(next.cursor).toBe('150');
    expect(calls.every((c) => c.auth === 'Bearer tok')).toBe(true);
  });

  it('flags an expired history id for a full resync', async () => {
    const { fn } = fakeFetch([['GET', '/history?', () => json({ error: 'gone' }, 404)]]);
    expect(await new GmailDriver(async () => 't', fn).list('1', null, 10)).toMatchObject({ resetRequired: true });
  });

  it('writes back read/archive and sends raw MIME on a thread', async () => {
    const { fn, calls } = fakeFetch([
      ['POST', '/modify', () => json({})],
      ['POST', '/messages/send', () => json({ id: 'sent1', threadId: 'th9' })],
    ]);
    const d = new GmailDriver(async () => 't', fn);
    await d.setRead({ id: 'g1' }, true);
    await d.archive({ id: 'g1' });
    expect(JSON.parse(calls[0]!.body!)).toEqual({ removeLabelIds: ['UNREAD'] });
    expect(JSON.parse(calls[1]!.body!)).toEqual({ removeLabelIds: ['INBOX'] });
    const sent = await d.send({ to: 'a@b.com', subject: 's', messageId: '<m@x>', headers: { 'x-gmail-thread-id': 'th9' } }, Buffer.from('RAW'));
    expect(JSON.parse(calls[2]!.body!)).toEqual({ raw: Buffer.from('RAW').toString('base64url'), threadId: 'th9' });
    expect(sent).toMatchObject({ providerMessageId: 'sent1', providerThreadId: 'th9' });
  });

  it('maps 401 and 429 to AuthError / ThrottleError', async () => {
    const a = fakeFetch([['GET', '/labels', () => json({}, 401)]]);
    await expect(new GmailDriver(async () => 't', a.fn).listFolders()).rejects.toBeInstanceOf(AuthError);
    const b = fakeFetch([['GET', '/labels', () => json({}, 429, { 'retry-after': '12' })]]);
    await expect(new GmailDriver(async () => 't', b.fn).listFolders()).rejects.toMatchObject({ retryAfterMs: 12000 });
    await expect(new GmailDriver(async () => 't', b.fn).listFolders()).rejects.toBeInstanceOf(ThrottleError);
  });

  it('watch registers a Pub/Sub topic', async () => {
    const { fn } = fakeFetch([['POST', '/watch', () => json({ historyId: '5', expiration: String(Date.now() + 7 * 86400_000) })]]);
    const sub = await new GmailDriver(async () => 't', fn, 'projects/p/topics/t').subscribe();
    expect(sub!.id).toBe('5');
    expect(await new GmailDriver(async () => 't', fn, '').subscribe()).toBeNull();
  });
});

describe('Graph driver (fixtures)', () => {
  const folders = { value: [{ id: 'inbox-id', displayName: 'Inbox', wellKnownName: 'inbox' }, { id: 'junk-id', displayName: 'Junk', wellKnownName: 'junkemail' }] };

  it('uses per-folder delta links, skipping junk and removed items', async () => {
    let deltaCalls = 0;
    const { fn } = fakeFetch([
      ['GET', '/me/mailFolders?', () => json(folders)],
      ['GET', 'skiptoken=p2', () => json({ value: [{ id: 'n1b' }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox-id/messages/delta?$deltatoken=token1' })],
      ['GET', '/mailFolders/inbox-id/messages/delta', (c) => {
        deltaCalls++;
        return c.url.includes('token1')
          ? json({ value: [{ id: 'n2' }, { id: 'gone', '@removed': { reason: 'deleted' } }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox-id/messages/delta?$deltatoken=token2' })
          : json({ value: [{ id: 'n1' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox-id/messages/delta?$skiptoken=p2' });
      }],
    ]);
    const d = new GraphDriver(async () => 'tok', fn);
    const first = await d.list(null, null, 100);
    expect(first.refs.map((r) => r.id)).toEqual(['n1', 'n1b']);
    const second = await d.list(first.cursor, null, 100);
    expect(second.refs.map((r) => r.id)).toEqual(['n2']);
    expect(JSON.parse(second.cursor!)['inbox-id']).toContain('token2');
    expect(deltaCalls).toBeGreaterThan(0);
  });

  it('fetches MIME plus conversation id, writes back, sends base64 MIME, manages subscriptions', async () => {
    const { fn, calls } = fakeFetch([
      ['GET', '/$value', () => new Response(rfc822({ from: 'bob@corp.com', to: 'me@x.com', subject: 'Graph', body: 'hello', messageId: 'gr1@corp' }), { headers: { 'content-type': 'message/rfc822' } })],
      ['GET', '/me/messages/n1?', () => json({ id: 'n1', conversationId: 'conv1', isRead: true, parentFolderId: 'inbox-id' })],
      ['PATCH', '/me/messages/n1', () => json({})],
      ['POST', '/move', () => json({})],
      ['POST', '/sendMail', () => new Response(null, { status: 202 })],
      ['POST', '/subscriptions', () => json({ id: 'sub1', expirationDateTime: new Date(Date.now() + 3 * 86400_000).toISOString() })],
      ['PATCH', '/subscriptions/sub1', () => json({ id: 'sub1', expirationDateTime: new Date(Date.now() + 3 * 86400_000).toISOString() })],
    ]);
    const d = new GraphDriver(async () => 'tok', fn);
    const [m] = await d.fetch([{ id: 'n1' }]);
    expect(m).toMatchObject({ providerThreadId: 'conv1', isRead: true, subject: 'Graph', headerMessageId: 'gr1@corp' });
    await d.setRead({ id: 'n1' }, false);
    await d.archive({ id: 'n1' });
    expect(calls.find((c) => c.method === 'PATCH')!.body).toBe(JSON.stringify({ isRead: false }));
    expect(JSON.parse(calls.find((c) => c.url.endsWith('/move'))!.body!)).toEqual({ destinationId: 'archive' });
    const sent = await d.send({ to: 'x@y.com', subject: 's', messageId: '<abc@x>' }, Buffer.from('MIME'));
    expect(sent.headerMessageId).toBe('abc@x');
    expect(calls.find((c) => c.url.endsWith('/sendMail'))!.body).toBe(Buffer.from('MIME').toString('base64'));
    expect((await d.subscribe('https://hook'))!.id).toBe('sub1');
    expect((await d.renewSubscription('sub1')).id).toBe('sub1');
  });
});

describe('OAuth flows and token refresh', () => {
  it('builds authorize URLs with the right scopes and signs/verifies state', () => {
    const o = new OAuthService(OAUTH_CFG);
    const state = o.signState({ tenantId: 't1', memberId: 'm1', provider: 'google', capabilities: ['mail', 'calendar'], scope: 'user' });
    const url = new URL(o.authorizeUrl('google', ['mail', 'calendar'], state));
    expect(url.searchParams.get('scope')).toContain('gmail.modify');
    expect(url.searchParams.get('scope')).toContain('auth/calendar');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(o.verifyState(state)).toMatchObject({ tenantId: 't1', memberId: 'm1' });
    expect(() => o.verifyState(state.slice(0, -3) + 'abc')).toThrow(/Invalid/);
    expect(() => o.verifyState(o.signState({ tenantId: 't', memberId: null, provider: 'microsoft', capabilities: [], scope: 'tenant' }, -1000))).toThrow(/expired/);
    expect(new URL(o.authorizeUrl('microsoft', ['mail'], state)).pathname).toContain('/oauth2/v2.0/authorize');
  });

  it('completes the callback, stores encrypted tokens, and refreshes expiring tokens', async () => {
    const idToken = `x.${Buffer.from(JSON.stringify({ email: 'Boss@Corp.com', name: 'Boss' })).toString('base64url')}.y`;
    let refreshes = 0;
    const { fn } = fakeFetch([
      ['POST', 'oauth2.googleapis.com/token', (c) => {
        if (c.body!.includes('refresh_token')) {
          refreshes++;
          return json({ access_token: 'access-2', expires_in: 3600 });
        }
        return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 1, scope: 'email', id_token: idToken });
      }],
    ]);
    const oauth = new OAuthService(OAUTH_CFG, fn);
    const { AccountsService } = await import('../../src/modules/connected-accounts/accounts.service');
    const accounts = new AccountsService(h.db, h.box, oauth);
    const state = oauth.signState({ tenantId: t.tenantId, memberId: t.memberId, provider: 'google', capabilities: ['mail', 'calendar'], scope: 'user' });
    const view = await accounts.completeOAuth(() => t.ctx, 'code123', state);
    expect(view).toMatchObject({ handle: 'boss@corp.com', provider: 'google', scope: 'user' });
    const stored = await h.q(t, (tx) => row<{ access_token_enc: string; refresh_token_enc: string }>(tx, sql`select access_token_enc, refresh_token_enc from connected_account where id = ${view.id}`));
    expect(stored!.access_token_enc).not.toContain('access-1');
    const channels = await h.q(t, (tx) => row<{ m: string; c: string }>(tx, sql`select (select count(*) from message_channel where connected_account_id = ${view.id})::text m, (select count(*) from calendar_channel where connected_account_id = ${view.id})::text c`));
    expect(channels).toEqual({ m: '1', c: '1' });

    const acct = (await accounts.get(t.ctx, view.id))!;
    acct.token_expires_at = new Date(Date.now() + 5000).toISOString(); // expires within a minute -> refresh
    expect(await accounts.accessToken(t.ctx, acct)).toBe('access-2');
    expect(refreshes).toBe(1);
    expect(await accounts.accessToken(t.ctx, acct)).toBe('access-2'); // cached now
    expect(refreshes).toBe(1);
  });

  it('marks the account auth-failed when the refresh token is revoked', async () => {
    const { fn } = fakeFetch([['POST', 'oauth2.googleapis.com/token', () => json({ error: 'invalid_grant' }, 400)]]);
    const { AccountsService } = await import('../../src/modules/connected-accounts/accounts.service');
    const accounts = new AccountsService(h.db, h.box, new OAuthService(OAUTH_CFG, fn));
    const id = (await h.q(t, (tx) => row<{ id: string }>(tx, sql`select id from connected_account where provider = 'google' limit 1`)))!.id;
    const acct = (await accounts.get(t.ctx, id))!;
    acct.token_expires_at = new Date(Date.now() - 1000).toISOString();
    await expect(accounts.accessToken(t.ctx, acct)).rejects.toBeInstanceOf(AuthError);
    expect((await accounts.get(t.ctx, id))!.auth_failed_at).not.toBeNull();
  });
});
