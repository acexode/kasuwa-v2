import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { renderMergeFields } from '../messaging/merge-fields';
import { verdict, wilson, type Verdict } from './ab-stats';
import { AbTestService, EMAIL_AB_VARIABLES } from './ab-tests.service';
import { BroadcastsService } from './broadcasts.service';
import { STAGE_TYPE } from './opportunity-stage';
import { CHANNEL_SEND_PORT, CONSENT_PORT, denyConsentFallback, unavailableChannelFallback, type ChannelSendPort, type ConsentPort } from './ports';
import { SendGateService } from './send-gate';

const BATCH = 200;
const BOUGHT_WINDOW_MS = 14 * 86_400_000;
const HOUR = 3_600_000;

/** Every thing a test can vary. The first group is for WhatsApp and SMS tests (this engine), the second for email tests (set up on a campaign, shown here in the same shape). */
export const CHAT_AB_VARIABLES = ['body', 'language', 'send_time', 'offer', 'other'] as const;
export const AB_VARIABLES = [...CHAT_AB_VARIABLES, ...EMAIL_AB_VARIABLES] as const;
export type AbVariable = (typeof AB_VARIABLES)[number];

export const AbExperimentInput = z.object({
  name: z.string().trim().min(1).max(120),
  channel: z.enum(['whatsapp', 'sms']),
  variable: z.enum(CHAT_AB_VARIABLES).default('body'),
  segmentId: z.string().uuid(),
  testPercent: z.number().int().min(1).max(100).default(20),
  metric: z.enum(['reply', 'read', 'bought']).default('reply'),
  measureHours: z.number().int().min(1).max(168).default(4),
  confidenceThreshold: z.union([z.literal(90), z.literal(95), z.literal(99)]).default(95),
  autoSendAt: z.string().datetime().nullable().optional(),
  variants: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(1600),
    templateName: z.string().trim().max(120).nullish(),
    templateLanguage: z.string().max(10).default('en'),
  })).min(2).max(4),
}).superRefine((v, ctx) => {
  if (v.channel === 'sms' && v.metric === 'read') ctx.addIssue({ code: 'custom', path: ['metric'], message: 'SMS has no read receipts, so it cannot be measured by reads' });
});

type TestRow = {
  id: string; name: string; channel: 'whatsapp' | 'sms'; variable: string; segment_id: string | null; test_percent: number; metric: 'reply' | 'read' | 'bought'; measure_hours: number;
  confidence_threshold: number; auto_send_at: string | null; status: 'draft' | 'testing' | 'done'; winner_variant_id: string | null; started_at: string | null; ended_at: string | null;
  winner_sent_at: string | null; created_at: string;
};
type VariantRow = { id: string; label: string; name: string; body: string; template_name: string | null; template_language: string };
type Obs = { variant_id: string; sent_at: Date; read_at: Date | null; replied_at: Date | null; bought_at: Date | null; revenue: string };

type Series = { label: string; points: { at: string; rate: number }[] }[];
export type AbDetail = {
  legacy: boolean; id: string; name: string; channel: 'whatsapp' | 'sms' | 'email'; variable: string; status: 'draft' | 'testing' | 'done'; segmentId: string | null; segmentName: string | null;
  testPercent: number; metric: 'reply' | 'read' | 'bought' | 'open' | 'click'; measureHours: number; confidenceThreshold: number; autoSendAt: string | null; startedAt: string | null; endedAt: string | null;
  winnerSentAt: string | null; measureEndsAt: string | null; measureElapsed: boolean; createdAt: string; winnerVariantId: string | null; phase: 'draft' | 'running' | 'pick' | 'done';
  counts: { tested: number; sent: number; waiting: number; skipped: number; perVariant: Record<string, number> };
  variants: VariantResult[];
  verdict: Verdict & { thresholdPct: number; leaderLabel: string | null; runnerUpLabel: string | null; confidencePct: number; extraEvents: number | null; extraRevenueMinor: string | null };
  series: Series;
  cost: { unitMinor: number; currencyCode: string; soFarMinor: string; winnerSendMinor: string };
  draft: { audience: number | null; excluded: Record<string, number> } | null;
  consent: boolean;
};
export type VariantResult = { id: string; label: string; name: string; body: string; sent: number; read: number | null; replied: number; bought: number; revenueMinor: string; x: number; rate: number; low: number; high: number };

/** When each metric counts: replies and reads inside the measure window, purchases inside 14 days of the send. */
export function observed(o: Obs, metric: TestRow['metric'], measureHours: number): boolean {
  const at = metric === 'reply' ? o.replied_at : metric === 'read' ? o.read_at : o.bought_at;
  if (!at) return false;
  const lim = metric === 'bought' ? BOUGHT_WINDOW_MS : measureHours * HOUR;
  return +new Date(at) - +new Date(o.sent_at) <= lim;
}

/**
 * A/B tests on WhatsApp and SMS (W18-C). A share of the audience is split evenly across the versions and messaged at once, the rest
 * are held. The result is a one-sided two-proportion z-test on the chosen measure (see ab-stats.ts); a winner is only called once it
 * clears the test's confidence bar. Releasing the winner re-checks consent, opt-outs and quiet hours for every held contact.
 */
@Injectable()
export class AbExperimentsService {
  constructor(
    private readonly db: DbService,
    private readonly broadcasts: BroadcastsService,
    private readonly legacy: AbTestService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channelPort?: ChannelSendPort,
  ) {}

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }
  private readonly gate = new SendGateService();

  private get channels(): ChannelSendPort { return this.channelPort ?? unavailableChannelFallback; }

  // ---- definition -----------------------------------------------------------------------------------------
  async create(ctx: RequestContext, body: unknown) {
    const b = parse(AbExperimentInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertSegment(tx, b.segmentId);
      const t = await row<{ id: string }>(tx, sql`insert into ab_test (tenant_id, name, channel, variable, segment_id, test_percent, metric, measure_hours, confidence_threshold, auto_send_at, created_by)
        values (${ctx.tenantId}, ${b.name}, ${b.channel}, ${b.variable}, ${b.segmentId}, ${b.testPercent}, ${b.metric}, ${b.measureHours}, ${b.confidenceThreshold}, ${b.autoSendAt ?? null}, ${ctx.memberId ?? null}) returning id`);
      await this.writeVariants(tx, ctx.tenantId, t!.id, b.variants);
      return { id: t!.id };
    });
  }

  async update(ctx: RequestContext, id: string, body: unknown) {
    const b = parse(AbExperimentInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertSegment(tx, b.segmentId);
      const r = await tx.execute(sql`update ab_test set name = ${b.name}, channel = ${b.channel}, variable = ${b.variable}, segment_id = ${b.segmentId}, test_percent = ${b.testPercent}, metric = ${b.metric},
        measure_hours = ${b.measureHours}, confidence_threshold = ${b.confidenceThreshold}, auto_send_at = ${b.autoSendAt ?? null}, updated_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'draft'`);
      if (!r.rowCount) throw conflict('Only a draft test can be edited');
      await tx.execute(sql`delete from ab_test_variant where test_id = ${id}`);
      await this.writeVariants(tx, ctx.tenantId, id, b.variants);
      return { id };
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from ab_test where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'draft'`);
      if (!r.rowCount) throw conflict('Only a draft test can be deleted');
    });
  }

  private async assertSegment(tx: Tx, segmentId: string): Promise<void> {
    if (!(await row(tx, sql`select 1 from segment where id = ${segmentId} and deleted_at is null and object_type = 'person'`))) throw badRequest('Pick a contact segment', [{ field: 'segmentId', message: 'Unknown segment' }]);
  }

  private async writeVariants(tx: Tx, tenantId: string, testId: string, vs: z.infer<typeof AbExperimentInput>['variants']): Promise<void> {
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i]!;
      await tx.execute(sql`insert into ab_test_variant (tenant_id, test_id, label, name, body, template_name, template_language) values (${tenantId}, ${testId}, ${String.fromCharCode(65 + i)}, ${v.name}, ${v.body}, ${v.templateName || null}, ${v.templateLanguage})`);
    }
  }

  // ---- running --------------------------------------------------------------------------------------------
  /** Freezes the audience: the test group is split evenly across the versions and queued, everyone else is held for the winner. */
  async start(ctx: RequestContext, id: string) {
    if (!(await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from ab_test where id = ${id} and tenant_id = ${ctx.tenantId}`)))) return this.legacy.start(ctx, id);
    if (!this.channels.configured) throw conflict('The messaging channel layer is not configured yet, so tests cannot be sent');
    return this.db.withTenantTx(ctx, async (tx) => {
      const t = await row<TestRow>(tx, sql`select * from ab_test where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      if (!t) throw notFound('A/B test not found');
      if (t.status !== 'draft') throw conflict(`The test is already ${t.status}`);
      const vs = await rows<VariantRow>(tx, sql`select * from ab_test_variant where test_id = ${id} order by label`);
      const { audience, excluded } = await this.broadcasts.audienceFor(tx, ctx.tenantId, t.segment_id!, t.channel);
      if (audience.length < vs.length) throw badRequest('Too few people in this segment can be messaged on this channel', Object.entries(excluded).map(([field, n]) => ({ field, message: `${n} excluded` })));
      const order = [...audience];
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
      const testN = t.test_percent >= 100 ? order.length : Math.min(order.length, Math.max(vs.length, Math.ceil((order.length * t.test_percent) / 100)));
      const rowsToInsert = order.map((a, i) => ({ personId: a.personId, phone: a.phone, variantId: i < testN ? vs[i % vs.length]!.id : null, phase: i < testN ? 'test' : 'rest' }));
      for (let i = 0; i < rowsToInsert.length; i += 500) {
        await tx.execute(sql`insert into ab_test_delivery (tenant_id, test_id, person_id, phone, variant_id, phase, held)
          select ${ctx.tenantId}, ${id}, (x->>'personId')::uuid, x->>'phone', (x->>'variantId')::uuid, x->>'phase', x->>'phase' = 'rest' from jsonb_array_elements(${JSON.stringify(rowsToInsert.slice(i, i + 500))}::jsonb) x on conflict (test_id, phone) do nothing`);
      }
      const all = testN >= order.length;
      await tx.execute(sql`update ab_test set status = ${all ? 'done' : 'testing'}, started_at = now(), ended_at = ${all ? sql`now()` : sql`null`}, updated_at = now() where id = ${id}`);
      return { status: all ? 'done' : 'testing', tested: testN, waiting: order.length - testN, excluded };
    });
  }

  /** Releases the held contacts with the chosen version. Without `force` only the significant leader may be sent. */
  async sendWinner(ctx: RequestContext, id: string, body: unknown) {
    const b = parse(z.object({ variantId: z.string().uuid(), force: z.boolean().default(false) }), body);
    const d = await this.detail(ctx, id);
    if (d.status !== 'testing') throw conflict('The test is not running');
    if (!d.variants.some((v) => v.id === b.variantId)) throw notFound('Version not found');
    if (!b.force && !(d.verdict.significant && d.verdict.leaderId === b.variantId)) throw conflict(`No version has cleared ${d.confidenceThreshold}% confidence yet; send one anyway to override`);
    if (d.legacy) return this.legacy.pickWinner(ctx, id, b.variantId);
    return this.db.withTenantTx(ctx, async (tx) => {
      const t = await row<{ status: string }>(tx, sql`select status from ab_test where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      if (t?.status !== 'testing') throw conflict('The test is not running');
      const n = await this.release(tx, id, b.variantId);
      return { released: n };
    });
  }

  private async release(tx: Tx, id: string, variantId: string): Promise<number> {
    const r = await tx.execute(sql`update ab_test_delivery set variant_id = ${variantId}, held = false where test_id = ${id} and held`);
    await tx.execute(sql`update ab_test set status = 'done', winner_variant_id = ${variantId}, ended_at = now(), winner_sent_at = now(), updated_at = now() where id = ${id}`);
    return r.rowCount ?? 0;
  }

  /** Ends the test without sending anything to the people who were held. */
  async end(ctx: RequestContext, id: string) {
    if (!(await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from ab_test where id = ${id} and tenant_id = ${ctx.tenantId}`)))) {
      if (await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from campaign_ab_test where campaign_id = ${id} and tenant_id = ${ctx.tenantId}`))) throw conflict('Email tests end by sending a version');
      throw notFound('A/B test not found');
    }
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update ab_test set status = 'done', ended_at = now(), updated_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'testing'`);
      if (!r.rowCount) throw conflict('The test is not running');
      await tx.execute(sql`update ab_test_delivery set status = 'skipped', reason = 'test_ended', held = false where test_id = ${id} and held`);
    });
    return { status: 'done' };
  }

  private async mergeBody(ctx: RequestContext, personId: string, text: string): Promise<string> {
    return renderMergeFields(text, await this.broadcasts.mergeContext(ctx, personId));
  }

  /** Cron (every minute). Re-checks opt-out and consent per message, so a STOP that arrives mid-send is honoured immediately. */
  async sendTick(tenantId: string): Promise<{ sent: number; skipped: number; failed: number; deferred: number }> {
    const ctx = systemContext(tenantId);
    const out = { sent: 0, skipped: 0, failed: 0, deferred: 0 };
    if (!this.channels.configured) return out;
    const live = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; channel: 'whatsapp' | 'sms' }>(tx, sql`select id, channel from ab_test where tenant_id = ${tenantId} and status in ('testing', 'done') and exists (select 1 from ab_test_delivery d where d.test_id = ab_test.id and d.status = 'queued' and not d.held)`));
    for (const t of live) {
      const variants = new Map((await this.db.withTenantTx(ctx, (tx) => rows<VariantRow>(tx, sql`select * from ab_test_variant where test_id = ${t.id}`))).map((v) => [v.id, v]));
      const batch = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; person_id: string; phone: string; variant_id: string }>(tx, sql`select id, person_id, phone, variant_id from ab_test_delivery
        where test_id = ${t.id} and status = 'queued' and not held and variant_id is not null and (not_before is null or not_before <= now()) order by id limit ${BATCH} for update skip locked`));
      for (const d of batch) {
        const set = (status: string, reason: string | null, messageId?: string) => this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update ab_test_delivery set status = ${status}, reason = ${reason}, provider_message_id = ${messageId ?? null}, sent_at = ${status === 'sent' ? sql`now()` : sql`null`} where id = ${d.id}`));
        try {
          const optedOut = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from marketing_optout where tenant_id = ${tenantId} and channel = ${t.channel} and phone = ${d.phone}`));
          if (optedOut) { await set('skipped', 'opted_out'); out.skipped++; continue; }
          const decision = await this.db.withTenantTx(ctx, (tx) => this.gate.check(tx, tenantId, this.consent, { personId: d.person_id, channel: t.channel, purpose: 'marketing' }));
          if (!decision.allowed) {
            if ((decision.reason === 'quiet_hours' || decision.reason === 'blocked_day') && decision.retryAt) {
              await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update ab_test_delivery set not_before = ${decision.retryAt!.toISOString()}, reason = ${decision.reason!} where id = ${d.id}`));
              out.deferred++;
              continue;
            }
            await set('skipped', decision.reason ?? 'no_consent');
            out.skipped++;
            continue;
          }
          const v = variants.get(d.variant_id)!;
          const text = await this.mergeBody(ctx, d.person_id, v.body);
          const res = await this.channels.send(tenantId, {
            channel: t.channel, to: d.phone, personId: d.person_id,
            ...(t.channel === 'whatsapp' && v.template_name ? { template: { name: v.template_name, language: v.template_language, params: [text] } } : { text }),
          });
          await set('sent', null, res.messageId);
          if (d.person_id) await this.db.withTenantTx(ctx, (tx) => this.gate.record(tx, tenantId, { personId: d.person_id, channel: t.channel, source: 'ab_test', sourceId: t.id }));
          out.sent++;
        } catch (e) {
          await set('failed', (e as Error).message.slice(0, 200));
          out.failed++;
        }
      }
    }
    return out;
  }

  /** Cron: sends the winner on its own once the measure window has passed, the send time is reached, the test group has gone out and the result is clear. */
  async autoSendDue(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from ab_test t where tenant_id = ${tenantId} and status = 'testing' and auto_send_at is not null and auto_send_at <= now() and started_at + make_interval(hours => measure_hours) <= now()
      and not exists (select 1 from ab_test_delivery d where d.test_id = t.id and d.phase = 'test' and d.status = 'queued')`));
    let n = 0;
    for (const t of due) {
      const d = await this.detail(ctx, t.id);
      if (!d.verdict.significant || !d.verdict.leaderId) continue;
      await this.db.withTenantTx(ctx, async (tx) => {
        const cur = await row<{ status: string }>(tx, sql`select status from ab_test where id = ${t.id} for update`);
        if (cur?.status !== 'testing') return;
        await this.release(tx, t.id, d.verdict.leaderId!);
        n++;
      });
    }
    return n;
  }

  // ---- results --------------------------------------------------------------------------------------------
  private async observations(tx: Tx, testId: string): Promise<Obs[]> {
    return rows<Obs>(tx, sql`
      select d.variant_id, d.sent_at,
        (select min(m.read_at) from chat_message m where m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = d.tenant_id) as read_at,
        (select min(r.created_at) from chat_message m join chat_message r on r.conversation_id = m.conversation_id and r.direction = 'IN' and r.created_at > d.sent_at where m.external_id = d.provider_message_id and m.direction = 'OUT' and m.tenant_id = d.tenant_id) as replied_at,
        w.bought_at, coalesce(w.revenue, 0)::text as revenue
      from ab_test_delivery d
      left join lateral (select min(coalesce(o.close_date::timestamptz, o.updated_at)) as bought_at, sum((o.amount->>'amountMinor')::bigint) as revenue from opportunity o
        where o.point_of_contact_id = d.person_id and o.tenant_id = d.tenant_id and o.deleted_at is null and ${STAGE_TYPE} = 'WON'
          and coalesce(o.close_date::timestamptz, o.updated_at) >= date_trunc('day', d.sent_at) and coalesce(o.close_date::timestamptz, o.updated_at) <= d.sent_at + interval '14 days') w on true
      where d.test_id = ${testId} and d.phase = 'test' and d.status = 'sent' and d.variant_id is not null and d.sent_at is not null`);
  }

  private results(t: TestRow, vs: VariantRow[], obs: Obs[]): VariantResult[] {
    return vs.map((v) => {
      const mine = obs.filter((o) => o.variant_id === v.id);
      const hit = (m: TestRow['metric']) => mine.filter((o) => observed(o, m, t.measure_hours));
      const x = hit(t.metric).length;
      const [rate, low, high] = wilson(x, mine.length);
      const bought = hit('bought');
      return {
        id: v.id, label: v.label, name: v.name, body: v.body, sent: mine.length,
        read: t.channel === 'sms' ? null : hit('read').length, replied: hit('reply').length, bought: bought.length,
        revenueMinor: bought.reduce((n, o) => n + BigInt(o.revenue), 0n).toString(), x, rate, low, high,
      };
    });
  }

  /** Cumulative rate of the chosen measure for each version, hour by hour from the start. */
  private series(t: TestRow, vs: VariantRow[], obs: Obs[], now = new Date()) {
    if (!t.started_at) return [];
    const start = +new Date(t.started_at);
    const end = t.ended_at ? +new Date(t.ended_at) : +now;
    const hours = Math.max(1, Math.min(24, Math.ceil((end - start) / HOUR)));
    const times = Array.from({ length: hours + 1 }, (_, i) => Math.min(end, start + i * HOUR));
    return vs.map((v) => {
      const mine = obs.filter((o) => o.variant_id === v.id);
      const evAt = (o: Obs) => (observed(o, t.metric, t.measure_hours) ? +new Date((t.metric === 'reply' ? o.replied_at : t.metric === 'read' ? o.read_at : o.bought_at)!) : null);
      const evs = mine.map(evAt).filter((e): e is number => e !== null);
      return { label: v.label, points: times.map((at) => ({ at: new Date(at).toISOString(), rate: mine.length ? evs.filter((e) => e <= at).length / mine.length : 0 })) };
    });
  }

  private async unit(ctx: RequestContext, channel: 'whatsapp' | 'sms') {
    return this.broadcasts.unitRate(ctx, channel);
  }

  /** Email tests set up on a campaign (the older A/B tool) shown in the same shape; the campaign id is the test id. */
  private async legacyDetail(ctx: RequestContext, id: string): Promise<AbDetail | null> {
    const c = await this.db.withTenantTx(ctx, (tx) => row<{ name: string; status: string; created_at: string }>(tx, sql`select name, status, created_at from message_campaign where id = ${id} and tenant_id = ${ctx.tenantId}`));
    const t = c ? await this.legacy.get(ctx, id) : null;
    if (!c || !t) return null;
    const measureEndsAt = t.startedAt ? new Date(+new Date(t.startedAt) + t.winnerAfterHours * HOUR).toISOString() : null;
    const elapsed = !!measureEndsAt && +new Date(measureEndsAt) <= Date.now();
    const metric = t.winnerMetric;
    const results: VariantResult[] = t.variants.map((v) => {
      const x = metric === 'click' ? v.clicked : v.opened;
      const [rate, low, high] = wilson(x, v.sent);
      // The version's name is the thing that differs: its subject, preheader, sender name, or just its label for a whole-body test.
      const name = t.variable === 'preheader' ? (v.preheader ?? '') : t.variable === 'from_name' ? (v.fromName ?? '') : t.variable === 'content' ? v.label : v.subject;
      return { id: v.id, label: v.label, name, body: '', sent: v.sent, read: v.opened, replied: 0, bought: 0, revenueMinor: '0', x, rate, low, high };
    });
    const threshold = 95;
    const v = verdict(results.map((r) => ({ id: r.id, label: r.label, n: r.sent, x: r.x })), threshold);
    const leader = results.find((r) => r.id === v.leaderId);
    const runner = results.find((r) => r.id === v.runnerUpId);
    const waiting = (await this.db.withTenantTx(ctx, (tx) => row<{ n: number }>(tx, sql`select count(*)::int n from campaign_delivery where campaign_id = ${id} and held`)))?.n ?? 0;
    return {
      id, name: c.name, channel: 'email', legacy: true, variable: t.variable, status: t.status === 'decided' ? 'done' : (t.status as 'draft' | 'testing'), segmentId: null, segmentName: null,
      testPercent: t.testPercent, metric, measureHours: t.winnerAfterHours, confidenceThreshold: threshold, autoSendAt: measureEndsAt,
      startedAt: t.startedAt, endedAt: null, winnerSentAt: null, measureEndsAt, measureElapsed: elapsed, createdAt: c.created_at, winnerVariantId: t.winnerVariantId,
      phase: t.status === 'draft' ? 'draft' : t.status === 'decided' ? 'done' : elapsed ? 'pick' : 'running',
      counts: { tested: results.reduce((n, r) => n + r.sent, 0), sent: results.reduce((n, r) => n + r.sent, 0), waiting, skipped: 0, perVariant: Object.fromEntries(results.map((r) => [r.id, r.sent])) },
      variants: results,
      verdict: { ...v, thresholdPct: threshold, leaderLabel: leader?.label ?? null, runnerUpLabel: runner?.label ?? null, confidencePct: Math.round(v.confidence * 100), extraEvents: v.significant ? Math.round(waiting * (v.upliftPts / 100)) : null, extraRevenueMinor: null },
      series: [],
      cost: { unitMinor: 0, currencyCode: '', soFarMinor: '0', winnerSendMinor: '0' },
      draft: null, consent: true,
    };
  }

  async detail(ctx: RequestContext, id: string): Promise<AbDetail> {
    const base = await this.db.withTenantTx(ctx, async (tx) => {
      const t = await row<TestRow & { segment_name: string | null }>(tx, sql`select t.*, s.name as segment_name from ab_test t left join segment s on s.id = t.segment_id where t.id = ${id} and t.tenant_id = ${ctx.tenantId}`);
      if (!t) return null;
      const vs = await rows<VariantRow>(tx, sql`select * from ab_test_variant where test_id = ${id} order by label`);
      const counts = await row<{ tested: number; sent: number; waiting: number; skipped: number; sent_all: number; released: number }>(tx, sql`select count(*) filter (where phase = 'test')::int tested, count(*) filter (where phase = 'test' and status = 'sent')::int sent,
        count(*) filter (where held)::int waiting, count(*) filter (where phase = 'rest' and not held and status <> 'skipped')::int released, count(*) filter (where status = 'skipped')::int skipped, count(*) filter (where status = 'sent')::int sent_all from ab_test_delivery where test_id = ${id}`);
      const perVariant = await rows<{ variant_id: string; n: number }>(tx, sql`select variant_id, count(*)::int n from ab_test_delivery where test_id = ${id} and phase = 'test' and variant_id is not null group by 1`);
      const obs = t.status === 'draft' ? [] : await this.observations(tx, id);
      const audience = t.status === 'draft' && t.segment_id ? await this.broadcasts.audienceFor(tx, ctx.tenantId, t.segment_id, t.channel).catch(() => null) : null;
      return { t, vs, counts: counts!, perVariant, obs, audience };
    });
    if (!base) {
      const l = await this.legacyDetail(ctx, id);
      if (!l) throw notFound('A/B test not found');
      return l;
    }
    const { t, vs, counts, perVariant, obs, audience } = base;
    const results = this.results(t, vs, obs);
    const v: Verdict = verdict(results.map((r) => ({ id: r.id, label: r.label, n: r.sent, x: r.x })), t.confidence_threshold);
    const leader = results.find((r) => r.id === v.leaderId);
    const runner = results.find((r) => r.id === v.runnerUpId);
    const unit = await this.unit(ctx, t.channel);
    const measureEndsAt = t.started_at ? new Date(+new Date(t.started_at) + t.measure_hours * HOUR).toISOString() : null;
    const elapsed = !!measureEndsAt && +new Date(measureEndsAt) <= Date.now();
    const perSend = (r?: VariantResult) => (r && r.sent ? Number(r.revenueMinor) / r.sent : 0);
    const uplift = v.upliftPts / 100;
    const restN = counts.waiting || counts.released;
    return {
      legacy: false, id: t.id, name: t.name, channel: t.channel, variable: t.variable, status: t.status, segmentId: t.segment_id, segmentName: t.segment_name,
      testPercent: t.test_percent, metric: t.metric, measureHours: t.measure_hours, confidenceThreshold: t.confidence_threshold, autoSendAt: t.auto_send_at,
      startedAt: t.started_at, endedAt: t.ended_at, winnerSentAt: t.winner_sent_at, measureEndsAt, measureElapsed: elapsed, createdAt: t.created_at,
      winnerVariantId: t.winner_variant_id,
      phase: t.status === 'draft' ? 'draft' : t.status === 'done' ? 'done' : elapsed ? 'pick' : 'running',
      counts: { tested: counts.tested, sent: counts.sent, waiting: counts.waiting, skipped: counts.skipped, perVariant: Object.fromEntries(perVariant.map((p) => [p.variant_id, p.n])) },
      variants: results,
      verdict: {
        ...v, thresholdPct: t.confidence_threshold, leaderLabel: leader?.label ?? null, runnerUpLabel: runner?.label ?? null, confidencePct: Math.round(v.confidence * 100),
        extraEvents: v.significant ? Math.round(restN * uplift) : null,
        extraRevenueMinor: v.significant && leader ? String(Math.max(0, Math.round(restN * (perSend(leader) - perSend(runner))))) : null,
      },
      series: this.series(t, vs, obs),
      cost: { unitMinor: unit.unitMinor, currencyCode: unit.currencyCode, soFarMinor: String(Math.round(unit.unitMinor * counts.sent_all)), winnerSendMinor: String(Math.round(unit.unitMinor * counts.waiting)) },
      draft: t.status === 'draft' ? { audience: audience?.audience.length ?? null, excluded: audience?.excluded ?? {} } : null,
      consent: this.consent.configured,
    };
  }

  /** The list page: one row per test, the four totals and what the finished tests taught. */
  async overview(ctx: RequestContext) {
    const ids = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from (select id, created_at from ab_test where tenant_id = ${ctx.tenantId} union all select campaign_id, coalesce(started_at, now()) from campaign_ab_test where tenant_id = ${ctx.tenantId}) x order by created_at desc, id`));
    const details: Awaited<ReturnType<AbExperimentsService['detail']>>[] = [];
    for (const { id } of ids) details.push(await this.detail(ctx, id));
    const clear = (d: (typeof details)[number]) => d.status !== 'draft' && d.verdict.significant;
    const reply = details.filter((d) => d.metric === 'reply' || d.metric === 'open');
    const winners = reply.filter((d) => clear(d));
    const quarterStart = new Date(Date.UTC(new Date().getUTCFullYear(), Math.floor(new Date().getUTCMonth() / 3) * 3, 1));
    const thisQ = details.filter((d) => d.status !== 'draft' && +new Date(d.startedAt ?? d.createdAt) >= +quarterStart);
    const extra = reply.filter((d) => d.winnerSentAt && d.verdict.significant).reduce((n, d) => n + (d.verdict.extraEvents ?? 0), 0);
    return {
      tests: details.map((d) => {
        const leader = d.variants.find((x) => x.id === d.verdict.leaderId);
        return {
          id: d.id, legacy: d.legacy, name: d.name, channel: d.channel, variable: d.variable, metric: d.metric, status: d.status, phase: d.phase, segmentName: d.segmentName, testPercent: d.testPercent,
          variants: d.variants.map((x) => ({ label: x.label, name: x.name, rate: x.rate, sent: x.sent })),
          confidencePct: d.status === 'draft' ? null : d.verdict.confidencePct, significant: d.verdict.significant,
          leaderLabel: d.verdict.leaderLabel, upliftPts: d.verdict.upliftPts, winnerLabel: d.variants.find((x) => x.id === d.winnerVariantId)?.label ?? null, leaderName: leader?.name ?? null,
        };
      }),
      totals: {
        running: details.filter((d) => d.status === 'testing').length,
        pickable: details.filter((d) => d.phase === 'pick').length,
        avgUpliftPts: winners.length ? winners.reduce((n, d) => n + d.verdict.upliftPts, 0) / winners.length : null,
        extraReplies: extra,
        thisQuarter: thisQ.length,
        thisQuarterClear: thisQ.filter((d) => d.verdict.significant).length,
      },
      learnings: details.filter((d) => d.status !== 'draft' && (d.phase === 'done' || d.phase === 'pick')).slice(0, 6).map((d) => ({
        kind: d.verdict.significant ? 'winner' : 'none', test: d.name, channel: d.channel, variable: d.variable, winner: d.variants.find((x) => x.id === d.verdict.leaderId)?.name ?? null, label: d.verdict.leaderLabel,
      })),
    };
  }
}
