import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row, rows } from '../../src/core/db/db.service';
import { createHarness, type TenantFixture } from '../support/harness';
import { CampaignsService, parseResendFeedback, parseSesFeedback } from '../../src/modules/campaigns/campaigns.service';
import { UnsubscribeService } from '../../src/modules/campaigns/unsubscribe.service';
import { LogMailer } from '../../src/modules/messaging/mailer/mailer';

const h = createHarness();
const SECRET = 'campaign-secret';
let t: TenantFixture;
let mailer: LogMailer;
let svc: CampaignsService;
let unsub: UnsubscribeService;

beforeAll(async () => {
  t = await h.tenant('camp');
  mailer = new LogMailer();
  svc = new CampaignsService(h.db, mailer, h.tracking, SECRET, 'http://pub.test');
  unsub = new UnsubscribeService(h.db, SECRET);
});
afterAll(() => h.db.onApplicationShutdown());

const token = (m: { headers?: Record<string, string> }) => /unsubscribe\/([^>,\s]+)/.exec(m.headers!['List-Unsubscribe']!)![1]!;

async function setup(name: string, emails: string[], extra: Partial<Parameters<CampaignsService['create']>[1]> = {}) {
  const list = await svc.createList(t.ctx, `${name} list`);
  await svc.addMembers(t.ctx, list.id, emails.map((email, i) => ({ email, mergeData: { first: `User${i}` } })));
  const c = await svc.create(t.ctx, { name, subject: 'Hello {{first}}', bodyHtml: '<p>Hi {{first}} <a href="https://shop.com/offer">offer</a></p>', fromEmail: 'news@mail.acme.com', listId: list.id, ...extra });
  return { list, id: c.id };
}

describe('campaigns', () => {
  it('validates list members, dedupes, and builds audience from people', async () => {
    const list = await svc.createList(t.ctx, 'L');
    expect(await svc.addMembers(t.ctx, list.id, [{ email: 'A@x.com' }, { email: 'a@x.com' }, { email: 'bad' }])).toEqual({ added: 1, invalid: ['bad'] });
    const p = await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name, emails) values (${t.tenantId}, '{}', '{"primaryEmail":"P@y.com","additionalEmails":[]}') returning id`));
    const noEmail = await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name) values (${t.tenantId}, '{}') returning id`));
    expect(await svc.addPeople(t.ctx, list.id, [p!.id, noEmail!.id])).toEqual({ added: 1, skippedNoEmail: 1 });
    expect((await svc.listLists(t.ctx)).find((l) => l.id === list.id)!.members).toBe(2);
  });

  it('sends with merge fields, tracking, unsubscribe headers, throttling and completion', async () => {
    const { id } = await setup('Launch', ['a@x.com', 'b@x.com', 'c@x.com'], { throttlePerMinute: 2 });
    const res = await svc.schedule(t.ctx, id);
    expect(res).toEqual({ status: 'sending', recipients: 3, suppressed: 0 });
    mailer.sent.length = 0;
    const first = await svc.sendTick(t.tenantId);
    expect(first).toEqual({ sent: 2, failed: 0, completed: 0 }); // throttled to 2/minute
    const m = mailer.sent[0]!;
    expect(m.subject).toBe('Hello User0');
    expect(m.headers!['List-Unsubscribe']).toContain('http://pub.test/api/v1/public/unsubscribe/');
    expect(m.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(m.html).toContain('/api/v1/t/c/');
    expect(m.html).toContain('/api/v1/t/o/');
    expect(m.html).toContain('Unsubscribe'); // fallback footer link
    expect(await svc.sendTick(t.tenantId)).toEqual({ sent: 1, failed: 0, completed: 1 });
    expect((await svc.get(t.ctx, id))!.status).toBe('sent');
    expect(await svc.stats(t.ctx, id)).toMatchObject({ recipients: 3, sent: 3, queued: 0 });
    await expect(svc.schedule(t.ctx, id)).rejects.toThrow(/only drafts/);
  });

  it('counts opens and clicks, ignoring bot opens', async () => {
    const { id } = await setup('Tracked', ['t1@x.com', 't2@x.com']);
    await svc.schedule(t.ctx, id);
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    const html = mailer.sent.find((m) => m.to === 't1@x.com')!.html!;
    const pix = /\/t\/o\/([\w-]+)\.gif/.exec(html)![1]!;
    const link = /\/t\/c\/([\w-]+)/.exec(html)![1]!;
    await h.tracking.record('open', pix, 'Mozilla/5.0 Chrome');
    await h.tracking.record('click', link, 'Mozilla/5.0 Chrome');
    const t2pix = /\/t\/o\/([\w-]+)\.gif/.exec(mailer.sent.find((m) => m.to === 't2@x.com')!.html!)![1]!;
    await h.tracking.record('open', t2pix, 'GoogleImageProxy'); // bot
    expect(await svc.stats(t.ctx, id)).toMatchObject({ opened: 1, clicked: 1 });
  });

  it('unsubscribe: one-click, topic-level and global; suppressed recipients are never sent', async () => {
    const topic = await svc.createTopic(t.ctx, 'Newsletter');
    const other = await svc.createTopic(t.ctx, 'Product updates');
    const { id } = await setup('News1', ['u1@x.com', 'u2@x.com'], { topicId: topic.id });
    await svc.schedule(t.ctx, id);
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    const tk = token(mailer.sent.find((m) => m.to === 'u1@x.com')!);
    const prefs = await unsub.preferences(tk);
    expect(prefs).toMatchObject({ email: 'u1@x.com', suppressed: false, currentTopicId: topic.id });
    expect(prefs.topics.map((x) => x.name)).toContain('Product updates');
    await unsub.oneClick(tk); // topic-scoped
    expect((await unsub.preferences(tk)).topics.find((x) => x.id === topic.id)!.subscribed).toBe(false);
    expect((await unsub.preferences(tk)).topics.find((x) => x.id === other.id)!.subscribed).toBe(true);
    expect(await svc.stats(t.ctx, id)).toMatchObject({ unsubscribed: 1 });

    // second campaign on the same topic: u1 is suppressed at schedule time
    const second = await setup('News2', ['u1@x.com', 'u2@x.com'], { topicId: topic.id });
    expect(await svc.schedule(t.ctx, second.id)).toMatchObject({ recipients: 2, suppressed: 1 });
    mailer.sent.length = 0;
    await svc.sendTick(t.tenantId);
    expect(mailer.sent.map((m) => m.to)).toEqual(['u2@x.com']);

    // global unsubscribe via the preference page, then resubscribe
    await unsub.unsubscribe(tk, null);
    expect((await svc.listSuppressions(t.ctx)).some((s) => s.email === 'u1@x.com' && s.reason === 'unsubscribe')).toBe(true);
    const third = await setup('Other', ['u1@x.com'], {});
    expect(await svc.schedule(t.ctx, third.id)).toMatchObject({ suppressed: 1 });
    await unsub.resubscribe(tk, null);
    expect((await unsub.preferences(tk)).suppressed).toBe(false);
    await expect(unsub.preferences(tk.slice(0, -2) + 'xx')).rejects.toThrow(/Invalid/);
  });

  it('bounce and complaint feedback suppress addresses; delivered updates status', async () => {
    const { id } = await setup('FB', ['ok@x.com', 'bounce@x.com', 'spam@x.com']);
    await svc.schedule(t.ctx, id);
    await svc.sendTick(t.tenantId);
    const refs = await h.q(t, (tx) => rows<{ email: string; provider_message_id: string }>(tx, sql`select email, provider_message_id from campaign_delivery where campaign_id = ${id}`));
    const pm = (e: string) => refs.find((r) => r.email === e)!.provider_message_id;
    const sesBounce = { Message: JSON.stringify({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent' }, mail: { messageId: pm('bounce@x.com') } }) };
    const [ev1] = parseSesFeedback(sesBounce);
    expect(await svc.applyFeedback(ev1!)).toBe(true);
    const [ev2] = parseResendFeedback({ type: 'email.complained', data: { email_id: pm('spam@x.com') } });
    await svc.applyFeedback(ev2!);
    const [ev3] = parseSesFeedback({ Message: JSON.stringify({ notificationType: 'Delivery', mail: { messageId: pm('ok@x.com') } }) });
    await svc.applyFeedback(ev3!);
    expect(await svc.applyFeedback({ kind: 'bounce', providerMessageId: 'unknown' })).toBe(false);
    expect(await svc.stats(t.ctx, id)).toMatchObject({ delivered: 1, bounced: 1, complained: 1 });
    const sup = (await svc.listSuppressions(t.ctx)).map((s) => `${s.email}:${s.reason}`);
    expect(sup).toEqual(expect.arrayContaining(['bounce@x.com:bounce', 'spam@x.com:complaint']));
    // soft bounce does not suppress
    const soft = parseSesFeedback({ Message: JSON.stringify({ notificationType: 'Bounce', bounce: { bounceType: 'Transient' }, mail: { messageId: pm('ok@x.com') } }) });
    await svc.applyFeedback(soft[0]!);
    expect((await svc.listSuppressions(t.ctx)).some((s) => s.email === 'ok@x.com')).toBe(false);
  });

  it('scheduled campaigns wait for their time; cancelling drops queued deliveries', async () => {
    const { id } = await setup('Later', ['l1@x.com']);
    expect((await svc.schedule(t.ctx, id, new Date(Date.now() + 3600_000))).status).toBe('scheduled');
    mailer.sent.length = 0;
    expect((await svc.sendTick(t.tenantId)).sent).toBe(0);
    await h.exec(t, sql`update message_campaign set scheduled_at = now() - interval '1 second' where id = ${id}`);
    expect((await svc.sendTick(t.tenantId)).sent).toBe(1);
    const c2 = await setup('Cancelled', ['k1@x.com']);
    await svc.schedule(t.ctx, c2.id, new Date(Date.now() + 3600_000));
    await svc.cancel(t.ctx, c2.id);
    expect((await svc.get(t.ctx, c2.id))!.status).toBe('cancelled');
    expect((await svc.stats(t.ctx, c2.id)).recipients).toBe(0);
  });

  it('is tenant-isolated', async () => {
    const other = await h.tenant('camp-other');
    expect(await svc.list(other.ctx)).toHaveLength(0);
    expect(await svc.listTopics(other.ctx)).toHaveLength(0);
    expect(await svc.listSuppressions(other.ctx)).toHaveLength(0);
    const mine = await svc.list(t.ctx);
    expect(await svc.get(other.ctx, (mine[0] as { id: string }).id)).toBeUndefined();
  });
});
