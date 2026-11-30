import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { NotificationService } from '../notifications/notifications.service';
import { periodBounds, rankAgents, type BoardPeriod } from './call-centre-board.logic';
import {
  BadgeRuleSchema, METRICS, METRIC_LABELS, metricFromRows, metricObject, rankMembers, windowRange,
  type BadgeRule, type Metric, type Period,
} from './gamification.logic';

export type LeaderRow = { rank: number; memberId: string; name: string; value: number };
const MAX_ROWS = 100_000;

@Injectable()
export class GamificationService {
  constructor(
    private readonly db: DbService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  private async names(ctx: RequestContext): Promise<Map<string, string>> {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; name: string }>(tx, sql`select tm.id, coalesce(nullif(u.name, ''), u.email) as name
      from tenant_member tm join "user" u on u.id = tm.user_id where tm.status = 'active'`));
    return new Map(rs.map((r) => [r.id, r.name]));
  }

  /**
   * Per-member totals for a metric over [from, to). Totals are computed with a system context on purpose: a leaderboard
   * compares everyone, so it must not shrink to what the viewer can open. Only per-member sums leave this method, never records.
   */
  async metricValues(tenantId: string, metric: Metric, from: Date, to: Date): Promise<Map<string, number>> {
    const sys = systemContext(tenantId);
    const iso = [from.toISOString(), to.toISOString()];
    const day = [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)];
    const object = metricObject(metric);
    const filter: Filter =
      metric === 'won_amount' || metric === 'won_count' ? ({ and: [{ stage: { eq: 'WON' } }, { closeDate: { between: day } }] } as Filter)
        : metric === 'tasks_completed' ? ({ and: [{ status: { eq: 'DONE' } }, { updatedAt: { between: iso } }] } as Filter)
          : ({ createdAt: { between: iso } } as Filter);
    const data: Record<string, unknown>[] = [];
    for await (const page of iterateRecords(this.gateway, sys, object, { filter })) {
      data.push(...page);
      if (data.length >= MAX_ROWS) break;
    }
    return metricFromRows(metric, data, from, to);
  }

  async leaderboard(ctx: RequestContext, metric: Metric, period: Period | { from: Date; to: Date }, limit = 20): Promise<{ metric: Metric; label: string; from: string; to: string; rows: LeaderRow[] }> {
    if (!METRICS.includes(metric)) throw badRequest('Unknown metric');
    const range = typeof period === 'string' ? windowRange(period) : period;
    const [values, names] = await Promise.all([this.metricValues(ctx.tenantId, metric, range.from, range.to), this.names(ctx)]);
    const ranked = rankMembers(values).slice(0, limit);
    return { metric, label: METRIC_LABELS[metric], from: range.from.toISOString(), to: range.to.toISOString(), rows: ranked.map((r) => ({ ...r, name: names.get(r.memberId) ?? 'Former member' })) };
  }

  /**
   * The sales board: one row per seller with won value, deals won and attainment against their quota (their own won-value target, or the
   * team-wide one), the rank change since the last period, and the badges they hold. Same shape as the call centre board so one page shows both.
   */
  async salesBoard(ctx: RequestContext, period: BoardPeriod, now = new Date()) {
    const b = periodBounds(period, now);
    const day = now.toISOString().slice(0, 10);
    const [wonNow, countNow, pipeNow, wonPrev, names] = await Promise.all([
      this.metricValues(ctx.tenantId, 'won_amount', b.from, b.to), this.metricValues(ctx.tenantId, 'won_count', b.from, b.to),
      this.metricValues(ctx.tenantId, 'pipeline_created', b.from, b.to), this.metricValues(ctx.tenantId, 'won_amount', b.prevFrom, b.prevTo), this.names(ctx),
    ]);
    const { targets, badges, recent } = await this.db.withTenantTx(ctx, async (tx) => ({
      targets: await rows<{ member_id: string | null; target_value: number }>(tx, sql`select member_id, target_value::float8 as target_value from gamification_target
        where metric = 'won_amount' and starts_on <= ${day} and ends_on >= ${day} order by starts_on desc`),
      badges: await rows<{ member_id: string; name: string; icon: string | null }>(tx, sql`select distinct on (a.member_id, a.badge_id) a.member_id, b.name, b.icon
        from badge_award a join badge b on b.id = a.badge_id order by a.member_id, a.badge_id, a.awarded_at desc`),
      recent: await rows<{ member_id: string; badge: string; awarded_at: string }>(tx, sql`select a.member_id, b.name as badge, a.awarded_at from badge_award a join badge b on b.id = a.badge_id order by a.awarded_at desc limit 6`),
    }));
    const teamTarget = targets.find((t) => t.member_id === null)?.target_value ?? null;
    const own = new Map(targets.filter((t) => t.member_id).map((t) => [t.member_id!, t.target_value]));
    const ids = new Set([...wonNow.keys(), ...countNow.keys(), ...pipeNow.keys()]);
    const agents = [...ids].map((id) => {
      const won = wonNow.get(id) ?? 0;
      const target = own.get(id) ?? teamTarget;
      return { memberId: id, name: names.get(id) ?? 'Former member', calls: countNow.get(id) ?? 0, overall: won, won, deals: countNow.get(id) ?? 0, pipeline: pipeNow.get(id) ?? 0, quotaPct: target ? Math.round((won / target) * 100) : null };
    });
    const ranked = rankAgents(agents);
    const prev = new Map(rankAgents([...wonPrev].map(([id, v]) => ({ memberId: id, name: names.get(id) ?? '', calls: 0, overall: v }))).map((r) => [r.memberId, r.rank]));
    const held = new Map<string, { name: string; icon: string | null }[]>();
    for (const x of badges) held.set(x.member_id, [...(held.get(x.member_id) ?? []), { name: x.name, icon: x.icon }]);
    const out = ranked.map((r) => ({
      rank: r.rank, rankChange: prev.has(r.memberId) ? prev.get(r.memberId)! - r.rank : null, memberId: r.memberId, name: r.name, team: null as string | null,
      wonAmount: r.won, wonCount: r.deals, pipeline: r.pipeline, quotaPct: r.quotaPct, badges: held.get(r.memberId) ?? [],
    }));
    const me = ctx.memberId ?? null;
    return {
      period, from: b.from.toISOString(), to: b.to.toISOString(), agentCount: out.length, viewerMemberId: me,
      rows: out.filter((r) => r.rank <= 10 || r.memberId === me),
      team: { wonAmount: out.reduce((n, r) => n + r.wonAmount, 0), wonCount: out.reduce((n, r) => n + r.wonCount, 0), quotaPct: teamTarget && out.length ? Math.round((out.reduce((n, r) => n + r.wonAmount, 0) / (teamTarget * out.length)) * 100) : null },
      improved: out.filter((r) => r.rankChange !== null && r.rankChange > 0).sort((x, y) => y.rankChange! - x.rankChange!).slice(0, 3).map((r) => ({ memberId: r.memberId, name: r.name, rankChange: r.rankChange!, wonAmount: r.wonAmount })),
      recentBadges: recent.map((r) => ({ memberId: r.member_id, name: names.get(r.member_id) ?? 'Former member', badge: r.badge, awardedAt: r.awarded_at })),
    };
  }

  // ---- targets ----
  listTargets(ctx: RequestContext, memberId?: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, member_id as "memberId", metric, target_value::float8 as "targetValue",
      to_char(starts_on, 'YYYY-MM-DD') as "startsOn", to_char(ends_on, 'YYYY-MM-DD') as "endsOn" from gamification_target
      where (${memberId ?? null}::uuid is null or member_id = ${memberId ?? null} or member_id is null) order by starts_on desc`));
  }

  async createTarget(ctx: RequestContext, t: { memberId?: string | null; metric: Metric; targetValue: number; startsOn: string; endsOn: string }) {
    if (!METRICS.includes(t.metric)) throw badRequest('Unknown metric');
    if (t.endsOn < t.startsOn) throw badRequest('The end date is before the start date');
    return this.db.withTenantTx(ctx, async (tx) => row<{ id: string }>(tx, sql`insert into gamification_target (tenant_id, member_id, metric, target_value, starts_on, ends_on)
      values (${ctx.tenantId}, ${t.memberId ?? null}, ${t.metric}, ${t.targetValue}, ${t.startsOn}, ${t.endsOn}) returning id`));
  }

  async removeTarget(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from gamification_target where id = ${id}`);
    });
  }

  /** Progress of active targets for a member (their own and team-wide ones). Team-wide targets measure that member's own result. */
  async progress(ctx: RequestContext, memberId: string, today = new Date().toISOString().slice(0, 10)) {
    const targets = (await this.listTargets(ctx, memberId)) as { id: string; memberId: string | null; metric: Metric; targetValue: number; startsOn: string; endsOn: string }[];
    const out = [];
    for (const t of targets.filter((x) => x.startsOn <= today && today <= x.endsOn)) {
      const from = new Date(`${t.startsOn}T00:00:00Z`);
      const to = new Date(new Date(`${t.endsOn}T00:00:00Z`).getTime() + 86_400_000);
      const value = (await this.metricValues(ctx.tenantId, t.metric, from, to)).get(memberId) ?? 0;
      out.push({ ...t, value, pct: Math.round((value / t.targetValue) * 1000) / 10 });
    }
    return out;
  }

  // ---- badges ----
  /** Awards every active badge a member qualifies for and has not got yet. Returns the new awards. */
  async evaluateBadges(tenantId: string): Promise<{ badgeId: string; memberId: string }[]> {
    const sys = systemContext(tenantId);
    const badges = await this.db.withTenantTx(sys, (tx) => rows<{ id: string; name: string; rule: unknown }>(tx, sql`select id, name, rule from badge where is_active and deleted_at is null`));
    const awarded: { badgeId: string; memberId: string }[] = [];
    const cache = new Map<string, Map<string, number>>();
    for (const b of badges) {
      const parsed = BadgeRuleSchema.safeParse(b.rule);
      if (!parsed.success) continue;
      const rule: BadgeRule = parsed.data;
      const { from, to } = windowRange(rule.window);
      const key = `${rule.metric}|${rule.window}`;
      if (!cache.has(key)) cache.set(key, await this.metricValues(tenantId, rule.metric, from, to));
      for (const [memberId, value] of cache.get(key)!) {
        if (value < rule.threshold) continue;
        const inserted = await this.db.withTenantTx(sys, (tx) => row(tx, sql`insert into badge_award (tenant_id, badge_id, member_id, context)
          values (${tenantId}, ${b.id}, ${memberId}, ${JSON.stringify({ metric: rule.metric, value, window: rule.window })}::jsonb) on conflict do nothing returning id`));
        if (!inserted) continue;
        awarded.push({ badgeId: b.id, memberId });
        await this.notifications?.notify(tenantId, { memberIds: [memberId], type: 'gamification.badge', title: `You earned the "${b.name}" badge`, link: '/gamification' });
      }
    }
    return awarded;
  }

  badgesOf(ctx: RequestContext, memberId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select a.badge_id as "badgeId", b.name, b.icon, b.description, a.awarded_at as "awardedAt", a.context
      from badge_award a join badge b on b.id = a.badge_id where a.member_id = ${memberId} order by a.awarded_at desc`));
  }

  recentAwards(ctx: RequestContext, limit = 10) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select a.member_id as "memberId", b.name as badge, a.awarded_at as "awardedAt" from badge_award a join badge b on b.id = a.badge_id order by a.awarded_at desc limit ${limit}`));
  }

  // ---- contests ----
  async startContest(ctx: RequestContext, id: string): Promise<void> {
    const c = await this.db.withTenantTx(ctx, (tx) => row<{ status: string; startsAt: string | null; endsAt: string | null }>(tx, sql`select status, starts_at as "startsAt", ends_at as "endsAt" from contest where id = ${id} and deleted_at is null`));
    if (!c) throw notFound('Contest not found');
    if (c.status !== 'DRAFT') throw badRequest('Only a draft contest can be started');
    if (!c.startsAt || !c.endsAt || new Date(c.endsAt) <= new Date(c.startsAt)) throw badRequest('Set a start and an end (after the start) first');
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update contest set status = 'ACTIVE', updated_at = now() where id = ${id}`);
    });
  }

  private async contest(ctx: RequestContext, id: string) {
    const c = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; name: string; metric: Metric; startsAt: Date | null; endsAt: Date | null; status: string; winners: unknown }>(tx,
      sql`select id, name, metric, starts_at as "startsAt", ends_at as "endsAt", status, winners from contest where id = ${id} and deleted_at is null`));
    if (!c) throw notFound('Contest not found');
    return c;
  }

  async standings(ctx: RequestContext, id: string) {
    const c = await this.contest(ctx, id);
    if (!c.startsAt || !c.endsAt) return { contest: c, rows: [] as LeaderRow[] };
    if (c.status === 'FINISHED' && Array.isArray(c.winners)) return { contest: c, rows: c.winners as LeaderRow[] };
    const lb = await this.leaderboard(ctx, c.metric, { from: new Date(c.startsAt), to: new Date(c.endsAt) }, 50);
    return { contest: c, rows: lb.rows };
  }

  /** Closes ended contests: freezes the final standings (top 10) so later edits to deals cannot change a result. */
  async finalizeDue(tenantId: string): Promise<number> {
    const sys = systemContext(tenantId);
    const due = await this.db.withTenantTx(sys, (tx) => rows<{ id: string }>(tx, sql`select id from contest where status = 'ACTIVE' and ends_at <= now() and deleted_at is null`));
    for (const d of due) {
      const { rows: top } = await this.standings(sys, d.id);
      await this.db.withTenantTx(sys, async (tx) => {
        await tx.execute(sql`update contest set status = 'FINISHED', winners = ${JSON.stringify(top.slice(0, 10))}::jsonb, updated_at = now() where id = ${d.id}`);
      });
      const winners = top.slice(0, 3).map((t) => t.memberId);
      if (winners.length) await this.notifications?.notify(tenantId, { memberIds: winners, type: 'gamification.contest_won', title: 'You placed in a contest', link: '/gamification' });
    }
    return due.length;
  }

  /** One payload for the team TV: leaderboard, active contests with standings, recent badges, targets. */
  async tv(ctx: RequestContext, metric: Metric = 'won_amount', period: Period = 'month') {
    const names = await this.names(ctx);
    const active = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from contest where status = 'ACTIVE' and deleted_at is null order by ends_at limit 3`));
    const contests = [];
    for (const c of active) {
      const s = await this.standings(ctx, c.id);
      contests.push({ id: c.id, name: s.contest.name, metric: s.contest.metric, endsAt: s.contest.endsAt, top: s.rows.slice(0, 5) });
    }
    return {
      generatedAt: new Date().toISOString(),
      leaderboard: await this.leaderboard(ctx, metric, period, 10),
      contests,
      recentBadges: (await this.recentAwards(ctx, 8) as { memberId: string; badge: string; awardedAt: string }[]).map((b) => ({ ...b, name: names.get(b.memberId) ?? 'Former member' })),
    };
  }
}
