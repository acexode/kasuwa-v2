import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row } from '../src/core/db/db.service';
import { createHarness, type TenantFixture } from './support/harness';
import { CampaignsService } from '../src/modules/campaigns/campaigns.service';
import { UnsubscribeService } from '../src/modules/campaigns/unsubscribe.service';
import { LogMailer } from '../src/modules/messaging/mailer/mailer';

const h = createHarness();
let t: TenantFixture;
let svc: CampaignsService;
let unsub: UnsubscribeService;

beforeAll(async () => {
  t = await h.tenant('w20d');
  svc = new CampaignsService(h.db, new LogMailer(), h.tracking, 'w20d-secret', 'http://pub.test');
  unsub = new UnsubscribeService(h.db, 'w20d-secret');
});
afterAll(() => h.db.onApplicationShutdown());

const person = (email: string) => h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name, emails) values (${t.tenantId}, '{}', ${JSON.stringify({ primaryEmail: email, additionalEmails: [] })}::jsonb) returning id`));

describe('W20-D email topics', () => {
  it('counts who can still be emailed and who opted out, and puts always-sent topics last', async () => {
    await person('one@x.com'); await person('two@x.com'); await person('three@x.com');
    await svc.addSuppression(t.ctx, 'three@x.com');
    const offers = await svc.createTopic(t.ctx, 'Offers');
    const billing = await svc.createTopic(t.ctx, 'Billing', 'Invoices', true);
    expect(billing.alwaysSent).toBe(true);
    await h.q(t, (tx) => tx.execute(sql`insert into topic_unsubscribe (tenant_id, topic_id, email) values (${t.tenantId}, ${offers.id}, 'one@x.com')`));
    const list = await svc.listTopics(t.ctx);
    const o = list.find((x) => x.id === offers.id)!;
    const b = list.find((x) => x.id === billing.id)!;
    // Three people have an address; one is suppressed, so two are reachable. One of them left Offers.
    expect(o).toMatchObject({ optedOut: 1, subscribed: 1, alwaysSent: false });
    expect(b).toMatchObject({ optedOut: 0, subscribed: 2, alwaysSent: true });
    expect(list.at(-1)!.id).toBe(billing.id);
  });

  it('updates the always-sent flag and keeps people from opting out of such a topic', async () => {
    const topic = await svc.createTopic(t.ctx, 'Receipts');
    expect((await svc.updateTopic(t.ctx, topic.id, { alwaysSent: true })).alwaysSent).toBe(true);
    const campaign = await svc.createList(t.ctx, 'L');
    await svc.addMembers(t.ctx, campaign.id, [{ email: 'rcpt@x.com' }]);
    const token = (await import('../src/modules/campaigns/unsubscribe-token.js')).signUnsubscribe('w20d-secret', { t: t.tenantId, e: 'rcpt@x.com' });
    await expect(unsub.unsubscribe(token, topic.id)).rejects.toThrow(/Unknown topic/);
  });
});

describe('W20-D sending health', () => {
  it('reports nothing when nothing was sent, and shares of the last 30 days otherwise', async () => {
    expect(await svc.sendingHealth(t.ctx)).toMatchObject({ sent: 0, deliveredPct: null, bouncedPct: null, bounceLimitPct: 5, complaintLimitPct: 0.3 });
    const list = await svc.createList(t.ctx, 'Health');
    const c = await svc.create(t.ctx, { name: 'H', subject: 's', bodyHtml: '<p>x</p>', fromEmail: 'n@mail.acme.com', listId: list.id });
    const statuses = ['delivered', 'delivered', 'delivered', 'bounced'];
    for (const [i, s] of statuses.entries()) {
      await h.q(t, (tx) => tx.execute(sql`insert into campaign_delivery (tenant_id, campaign_id, email, status, sent_at) values (${t.tenantId}, ${c.id}, ${`h${i}@x.com`}, ${s}, now())`));
    }
    expect(await svc.sendingHealth(t.ctx)).toMatchObject({ sent: 4, bouncedPct: 25, complainedPct: 0, deliveredPct: 75 });
  });
});
