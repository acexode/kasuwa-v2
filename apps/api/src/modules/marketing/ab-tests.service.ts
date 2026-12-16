import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CampaignsService } from '../campaigns/campaigns.service';
import { verdict as abVerdict, type Verdict } from './ab-stats';

/** What an email A/B test varies. The sender tells variants apart only by that one thing; the rest is copied from the campaign. */
export const EMAIL_AB_VARIABLES = ['subject', 'preheader', 'from_name', 'content'] as const;

export const AbTestInput = z.object({
  variable: z.enum(EMAIL_AB_VARIABLES).default('subject'),
  /** Anything a variant leaves out is the campaign's own value, so a subject test only has to write the subjects. */
  variants: z.array(z.object({ label: z.string().min(1).max(40), subject: z.string().min(1).optional(), bodyHtml: z.string().min(1).optional(), preheader: z.string().max(200).optional(), fromName: z.string().max(120).optional(), percent: z.number().int().min(1).max(100) })).min(2).max(5),
  /** Share of the audience that takes part in the test; the rest waits for the winner. */
  testPercent: z.number().int().min(1).max(100).default(20),
  winnerMetric: z.enum(['open', 'click']).default('open'),
  winnerAfterHours: z.number().int().min(1).max(168).default(4),
  /** The bar the leading version must clear before it is sent to the rest, in percent (same test as the channel A/B engine). */
  confidenceThreshold: z.union([z.literal(90), z.literal(95), z.literal(99)]).default(95),
  /** Extra hours after the waiting period to keep testing; then a test with no clear winner ends and sends nothing more. */
  deadlineHours: z.number().int().min(0).max(336).default(24),
}).refine((v) => v.variants.reduce((s, x) => s + x.percent, 0) === 100, { message: 'Variant percentages must add up to 100', path: ['variants'] });

/** Variant index for the i-th test recipient: cumulative percent boundaries over `testN` recipients, so tiny audiences still cover every variant. */
export function assignVariants(testN: number, percents: number[]): number[] {
  const out: number[] = [];
  let acc = 0;
  const bounds = percents.map((p) => (acc += p));
  for (let i = 0; i < testN; i++) {
    const pos = ((i + 0.5) / testN) * 100;
    out.push(Math.max(0, bounds.findIndex((b) => pos < b)));
  }
  return out;
}

type Variant = { id: string; label: string; percent: number };
type TestRow = { variable: string; campaign_id: string; tenant_id: string; test_percent: number; winner_metric: 'open' | 'click'; winner_after_hours: number; confidence_threshold: number; deadline_hours: number; status: string; winner_variant_id: string | null; started_at: string | null };

@Injectable()
export class AbTestService {
  constructor(private readonly db: DbService, private readonly campaigns: CampaignsService) {}

  async configure(ctx: RequestContext, campaignId: string, body: unknown) {
    const b = parse(AbTestInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<{ status: string; subject: string; body_html: string }>(tx, sql`select status, subject, body_html from message_campaign where id = ${campaignId} and tenant_id = ${ctx.tenantId} for update`);
      if (!c) throw notFound('Campaign not found');
      if (c.status !== 'draft') throw conflict('Only draft campaigns can be set up for an A/B test');
      const need = { subject: 'subject', preheader: 'preheader', from_name: 'fromName', content: 'bodyHtml' }[b.variable] as 'subject' | 'preheader' | 'fromName' | 'bodyHtml';
      const missing = b.variants.findIndex((v) => !v[need]?.trim());
      if (missing !== -1) throw badRequest(`Each version needs its own ${b.variable.replace('_', ' ')}`, [{ field: `variants.${missing}.${need}`, message: 'required' }]);
      await tx.execute(sql`delete from campaign_variant where campaign_id = ${campaignId}`);
      for (const v of b.variants) await tx.execute(sql`insert into campaign_variant (tenant_id, campaign_id, label, subject, body_html, percent, preheader, from_name) values (${ctx.tenantId}, ${campaignId}, ${v.label}, ${b.variable === 'subject' ? v.subject! : c.subject}, ${b.variable === 'content' ? v.bodyHtml! : c.body_html}, ${v.percent}, ${b.variable === 'preheader' ? v.preheader! : null}, ${b.variable === 'from_name' ? v.fromName! : null})`);
      await tx.execute(sql`insert into campaign_ab_test (campaign_id, tenant_id, test_percent, winner_metric, winner_after_hours, confidence_threshold, deadline_hours, status, variable) values (${campaignId}, ${ctx.tenantId}, ${b.testPercent}, ${b.winnerMetric}, ${b.winnerAfterHours}, ${b.confidenceThreshold}, ${b.deadlineHours}, 'draft', ${b.variable})
        on conflict (campaign_id) do update set variable = excluded.variable, test_percent = excluded.test_percent, winner_metric = excluded.winner_metric, winner_after_hours = excluded.winner_after_hours, confidence_threshold = excluded.confidence_threshold, deadline_hours = excluded.deadline_hours, status = 'draft', winner_variant_id = null, started_at = null, decided_at = null`);
      return this.readTx(tx, ctx.tenantId, campaignId);
    });
  }

  private async readTx(tx: Tx, tenantId: string, campaignId: string) {
    const t = await row<TestRow>(tx, sql`select * from campaign_ab_test where campaign_id = ${campaignId} and tenant_id = ${tenantId}`);
    if (!t) return null;
    const variants = await rows<{ id: string; label: string; subject: string; preheader: string | null; fromName: string | null; percent: number; sent: number; opened: number; clicked: number }>(tx, sql`
      select v.id, v.label, v.subject, v.preheader, v.from_name as "fromName", v.percent,
        (select count(*)::int from campaign_delivery d where d.variant_id = v.id and d.status in ('sent', 'delivered', 'bounced', 'complained')) as sent,
        (select count(*)::int from campaign_delivery d where d.variant_id = v.id and d.opened_at is not null) as opened,
        (select count(*)::int from campaign_delivery d where d.variant_id = v.id and d.clicked_at is not null) as clicked
      from campaign_variant v where v.campaign_id = ${campaignId} order by v.label`);
    const verdict = AbTestService.verdictOf(variants, t.winner_metric, t.confidence_threshold);
    // While testing, the page says whether it is still gathering evidence or has run out of time without a clear result.
    const deadlineAt = t.started_at ? new Date(new Date(t.started_at).getTime() + (t.winner_after_hours + t.deadline_hours) * 3_600_000).toISOString() : null;
    return { campaignId, variable: t.variable, testPercent: t.test_percent, winnerMetric: t.winner_metric, winnerAfterHours: t.winner_after_hours, confidenceThreshold: t.confidence_threshold, deadlineHours: t.deadline_hours, status: t.status, winnerVariantId: t.winner_variant_id, startedAt: t.started_at, deadlineAt, verdict, variants };
  }

  async get(ctx: RequestContext, campaignId: string) {
    return this.db.withTenantTx(ctx, (tx) => this.readTx(tx, ctx.tenantId, campaignId));
  }

  /** Materialises the audience, assigns the test group to variants and holds everyone else until a winner is chosen. */
  async start(ctx: RequestContext, campaignId: string) {
    const test = await this.get(ctx, campaignId);
    if (!test) throw notFound('This campaign has no A/B test');
    if (test.status !== 'draft') throw conflict(`The test is already ${test.status}`);
    try {
      await this.campaigns.schedule(ctx, campaignId, undefined, async (tx, id) => {
        const vs = await rows<Variant>(tx, sql`select id, label, percent from campaign_variant where campaign_id = ${id} order by label`);
        const ds = await rows<{ id: string }>(tx, sql`select id from campaign_delivery where campaign_id = ${id} and status = 'queued' order by md5(id::text)`);
        const testN = test.testPercent >= 100 ? ds.length : Math.min(ds.length, Math.max(vs.length, Math.ceil((ds.length * test.testPercent) / 100)));
        const assigned = assignVariants(testN, vs.map((v) => v.percent));
        for (let i = 0; i < ds.length; i++) {
          if (i < testN) await tx.execute(sql`update campaign_delivery set variant_id = ${vs[assigned[i]!]!.id}, held = false where id = ${ds[i]!.id}`);
          else await tx.execute(sql`update campaign_delivery set held = true where id = ${ds[i]!.id}`);
        }
        await tx.execute(sql`update campaign_ab_test set status = ${testN >= ds.length ? 'decided' : 'testing'}, started_at = now(), decided_at = ${testN >= ds.length ? sql`now()` : sql`null`} where campaign_id = ${id}`);
      });
    } catch (e) {
      if (e instanceof Error && /audience|only drafts|not found/i.test(e.message)) throw badRequest(e.message);
      throw e;
    }
    return this.get(ctx, campaignId);
  }

  /** Releases the held recipients with the given variant. */
  private async release(tx: Tx, campaignId: string, variantId: string): Promise<void> {
    await tx.execute(sql`update campaign_delivery set variant_id = ${variantId}, held = false where campaign_id = ${campaignId} and held`);
    await tx.execute(sql`update campaign_ab_test set status = 'decided', winner_variant_id = ${variantId}, decided_at = now() where campaign_id = ${campaignId}`);
  }

  /** The deadline passed with no version clearly ahead: nothing more is sent, and the held recipients are marked so the campaign can finish. */
  private async endWithoutWinner(tx: Tx, campaignId: string): Promise<void> {
    await tx.execute(sql`update campaign_delivery set status = 'suppressed', held = false, error = 'no_clear_winner' where campaign_id = ${campaignId} and held and status = 'queued'`);
    await tx.execute(sql`update campaign_ab_test set status = 'no_winner', decided_at = now() where campaign_id = ${campaignId}`);
  }

  async pickWinner(ctx: RequestContext, campaignId: string, variantId: string) {
    await this.db.withTenantTx(ctx, async (tx) => {
      const ok = await row(tx, sql`select 1 from campaign_variant where id = ${variantId} and campaign_id = ${campaignId} and tenant_id = ${ctx.tenantId}`);
      if (!ok) throw notFound('Variant not found');
      const t = await row<{ status: string }>(tx, sql`select status from campaign_ab_test where campaign_id = ${campaignId} and tenant_id = ${ctx.tenantId} for update`);
      if (t?.status !== 'testing') throw conflict('The test is not running');
      await this.release(tx, campaignId, variantId);
    });
    return this.get(ctx, campaignId);
  }

  /** Is the leader ahead by more than luck? Same one-sided two-proportion z-test the channel A/B engine uses, against the test's 90/95/99% bar. */
  static verdictOf(variants: { id: string; label: string; sent: number; opened: number; clicked: number }[], metric: 'open' | 'click', threshold: number): Verdict {
    return abVerdict(variants.map((v) => ({ id: v.id, label: v.label, n: v.sent, x: metric === 'open' ? v.opened : v.clicked })), threshold);
  }

  /** Highest rate wins; ties go to the earlier label. Variants with nothing sent score 0. Only for an operator-facing hint: auto-send needs the significance bar. */
  static pickBest(variants: { id: string; label: string; sent: number; opened: number; clicked: number }[], metric: 'open' | 'click'): string | null {
    if (!variants.length) return null;
    const rate = (v: (typeof variants)[number]) => (v.sent ? (metric === 'open' ? v.opened : v.clicked) / v.sent : 0);
    return [...variants].sort((a, b) => rate(b) - rate(a) || a.label.localeCompare(b.label))[0]!.id;
  }

  /**
   * Cron: once the waiting period has passed and the test group has gone out, sends the winner to everyone else, but only when the leader clears the
   * test's confidence bar. Below the bar the test keeps going; past its deadline it ends as "no clear winner" and the held recipients are never sent.
   * Returns how many tests were closed (a winner sent, or ended with none).
   */
  async decideDue(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ campaign_id: string; winner_metric: 'open' | 'click'; confidence_threshold: number; deadline_at: string }>(tx, sql`select campaign_id, winner_metric, confidence_threshold, started_at + make_interval(hours => winner_after_hours + deadline_hours) as deadline_at from campaign_ab_test where status = 'testing' and started_at + make_interval(hours => winner_after_hours) <= now()`));
    let n = 0;
    for (const t of due) {
      await this.db.withTenantTx(ctx, async (tx) => {
        const pending = await row<{ n: number }>(tx, sql`select count(*)::int n from campaign_delivery where campaign_id = ${t.campaign_id} and status = 'queued' and not held and variant_id is not null`);
        if (pending!.n > 0) return; // test group still going out
        const full = await this.readTx(tx, tenantId, t.campaign_id);
        const v = AbTestService.verdictOf(full!.variants, t.winner_metric, t.confidence_threshold);
        if (v.significant && v.leaderId) {
          await this.release(tx, t.campaign_id, v.leaderId);
          n++;
        } else if (new Date(t.deadline_at).getTime() <= Date.now()) {
          await this.endWithoutWinner(tx, t.campaign_id);
          n++;
        }
        // Otherwise: keep testing.
      });
    }
    return n;
  }
}
