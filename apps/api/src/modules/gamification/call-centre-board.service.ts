import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { WFM_PORT, type WfmPort } from '../telephony/ports';
import { unconfiguredWfm } from '../telephony/wfm-http.adapter';
import { deriveFlags, type TranscriptLine } from '../qa/review.logic';
import {
  DEFAULT_CALLS_PER_DAY, DEFAULT_WEIGHTS, LOCAL_OFFSET_MS, biggestMove, callsPart, csatPart, overallScore, periodBounds, rankAgents, validWeights, weekdaysBetween,
  type BoardPeriod, type Weights,
} from './call-centre-board.logic';

/** Rows an agent sees: the top of the board, plus their own row. Supervisors can ask for everyone. */
export const TOP_VISIBLE = 10;

type Window = { from: Date; to: Date };
type AgentRow = { member_id: string; name: string; team: string | null; calls: string; aht: string | null; qa: string | null; csat: string | null };
type Agent = {
  memberId: string; name: string; team: string | null; calls: number; ahtSeconds: number | null; qa: number | null; csat: number | null; adherence: number | null; overall: number | null;
};

const n = (v: string | null): number | null => (v === null ? null : Number(v));

@Injectable()
export class CallCentreBoardService {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    @Optional() @Inject(WFM_PORT) private readonly wfm?: WfmPort,
  ) {}

  /** Period adherence per member from the WFM system, when one is configured. Members it has no schedule for stay out of the map. */
  private async adherenceFor(ctx: RequestContext, from: Date, to: Date): Promise<Map<string, number>> {
    const byMember = new Map<string, number>();
    if (!this.wfm || this.wfm === unconfiguredWfm) return byMember;
    const ids = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from tenant_member where status = 'active'`));
    const res = await this.wfm.adherenceHistory(ctx, ids.map((i) => i.id), from, to);
    for (const r of res.rows) if (r.adherencePct !== null) byMember.set(r.memberId, r.adherencePct);
    return byMember;
  }

  async scoring(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ weights: Weights; calls_per_day: number; updated_by_name: string | null }>(tx, sql`select weights, calls_per_day, updated_by_name from call_centre_scoring`));
    return { weights: r?.weights ?? DEFAULT_WEIGHTS, callsPerDay: r?.calls_per_day ?? DEFAULT_CALLS_PER_DAY, updatedBy: r?.updated_by_name ?? null, adherence: (this.wfm && this.wfm !== unconfiguredWfm ? 'live' : 'unavailable') as 'live' | 'unavailable' };
  }

  async setScoring(ctx: RequestContext, input: { weights: Weights; callsPerDay: number }) {
    this.permissions.assertFlag(ctx, PermissionFlag.QA_MANAGE);
    if (!validWeights(input.weights)) throw badRequest('The four weights are whole percentages and add up to 100');
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into call_centre_scoring (tenant_id, weights, calls_per_day, updated_at, updated_by_name)
      values (${ctx.tenantId}, ${JSON.stringify(input.weights)}::jsonb, ${input.callsPerDay}, now(), ${ctx.userName ?? null})
      on conflict (tenant_id) do update set weights = excluded.weights, calls_per_day = excluded.calls_per_day, updated_at = now(), updated_by_name = excluded.updated_by_name`));
    return this.scoring(ctx);
  }

  private async window(tx: Tx, w: Window, perDay: number, weights: Weights, adherence: Map<string, number>): Promise<Agent[]> {
    const from = w.from.toISOString();
    const to = w.to.toISOString();
    const rs = await rows<AgentRow>(tx, sql`
      with calls as (
        select agent_id, count(*) filter (where answered_at is not null) as calls,
               avg(talk_seconds) filter (where answered_at is not null and talk_seconds is not null) as aht,
               mode() within group (order by campaign) as team
        from call_record where deleted_at is null and agent_id is not null and started_at >= ${from} and started_at < ${to} group by agent_id),
      qa as (
        select agent_id, avg(score) as qa from qa_evaluation
        where status in ('SUBMITTED', 'RESOLVED') and calibration_id is null and agent_id is not null and score is not null and submitted_at >= ${from} and submitted_at < ${to} group by agent_id),
      cs as (
        select c.agent_id, avg(sr.score) as csat from survey_response sr join call_record c on (sr.call_id = c.id or (sr.ticket_id is not null and sr.ticket_id = c.ticket_id))
        where sr.kind = 'csat' and sr.score is not null and sr.deleted_at is null and c.agent_id is not null and sr.created_at >= ${from} and sr.created_at < ${to} group by c.agent_id)
      select tm.id as member_id, coalesce(nullif(u.name, ''), u.email) as name, calls.team, coalesce(calls.calls, 0) as calls, calls.aht, qa.qa, cs.csat
      from tenant_member tm join "user" u on u.id = tm.user_id
      left join calls on calls.agent_id = tm.id left join qa on qa.agent_id = tm.id left join cs on cs.agent_id = tm.id
      where tm.status = 'active' and (calls.agent_id is not null or qa.agent_id is not null)`);
    const days = weekdaysBetween(new Date(w.from.getTime() + LOCAL_OFFSET_MS), new Date(w.to.getTime() + LOCAL_OFFSET_MS));
    return rs.map((r) => {
      const qa = n(r.qa) === null ? null : Math.round(n(r.qa)!);
      const csat = n(r.csat) === null ? null : Math.round(n(r.csat)! * 10) / 10;
      const calls = Number(r.calls);
      const parts = { qa, csat: csatPart(csat), calls: calls > 0 ? callsPart(calls, perDay, days) : null, adherence: adherence.get(r.member_id) ?? null };
      return { memberId: r.member_id, name: r.name, team: r.team, calls, ahtSeconds: n(r.aht) === null ? null : Math.round(n(r.aht)!), qa, csat, adherence: parts.adherence, overall: overallScore(parts, weights) };
    });
  }

  /** The side-column figures: CSAT across every response in the period, and service level against each queue's own target. */
  private async teamStats(tx: Tx, from: Date, to: Date) {
    const f = from.toISOString();
    const t = to.toISOString();
    const cs = await row<{ avg: string | null; responses: string }>(tx, sql`select avg(sr.score) as avg, count(*) as responses
      from survey_response sr join call_record c on (sr.call_id = c.id or (sr.ticket_id is not null and sr.ticket_id = c.ticket_id))
      where sr.kind = 'csat' and sr.score is not null and sr.deleted_at is null and c.agent_id is not null and sr.created_at >= ${f} and sr.created_at < ${t}`);
    const sl = await row<{ inbound: string; ok: string }>(tx, sql`select count(*) as inbound,
        count(*) filter (where c.answered_at is not null and c.wait_seconds <= coalesce(q.sl_target_seconds, 20)) as ok
      from call_record c left join routing_queue q on q.name = c.campaign
      where c.direction = 'INBOUND' and c.deleted_at is null and c.started_at >= ${f} and c.started_at < ${t}`);
    const target = await row<{ pct: number; seconds: number }>(tx, sql`select sl_target_pct as pct, sl_target_seconds as seconds from routing_queue group by 1, 2 order by count(*) desc, 1 desc, 2 limit 1`);
    const inbound = Number(sl?.inbound ?? 0);
    return {
      csat: { avg: n(cs?.avg ?? null) === null ? null : Math.round(n(cs!.avg)! * 10) / 10, responses: Number(cs?.responses ?? 0) },
      serviceLevel: { pct: inbound ? Math.round((Number(sl!.ok) / inbound) * 100) : null, targetPct: target?.pct ?? 80, targetSeconds: target?.seconds ?? 20 },
    };
  }

  async leaderboard(ctx: RequestContext, f: { period: BoardPeriod; team?: string; all?: boolean }) {
    const supervisor = this.permissions.hasFlag(ctx, PermissionFlag.QA_MANAGE) || this.permissions.hasFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    const cfg = await this.scoring(ctx);
    const b = periodBounds(f.period);
    const adhNow = await this.adherenceFor(ctx, b.from, b.to);
    const adhBefore = await this.adherenceFor(ctx, b.prevFrom, b.prevTo);
    const { now, before, coached, stats } = await this.db.withTenantTx(ctx, async (tx) => {
      const now = await this.window(tx, { from: b.from, to: b.to }, cfg.callsPerDay, cfg.weights, adhNow);
      const before = await this.window(tx, { from: b.prevFrom, to: b.prevTo }, cfg.callsPerDay, cfg.weights, adhBefore);
      const coachedRows = await rows<{ agent_id: string }>(tx, sql`select distinct e.agent_id from qa_coaching_note cn join qa_evaluation e on e.id = cn.evaluation_id
        where e.agent_id is not null and cn.created_at >= ${b.prevFrom.toISOString()} and cn.created_at < ${b.to.toISOString()}`);
      return { now, before, coached: new Set(coachedRows.map((r) => r.agent_id)), stats: await this.teamStats(tx, b.from, b.to) };
    });

    const teams = [...new Set(now.map((a) => a.team).filter((t): t is string => !!t))].sort();
    const scoped = f.team ? now.filter((a) => a.team === f.team) : now;
    const ranked = rankAgents(scoped);
    const prevRank = new Map(rankAgents(f.team ? before.filter((a) => a.team === f.team) : before).map((a) => [a.memberId, a.rank]));
    const prevBy = new Map(before.map((a) => [a.memberId, a]));
    const withDelta = ranked.map((a) => ({ ...a, delta: prevRank.has(a.memberId) ? prevRank.get(a.memberId)! - a.rank : null, previous: prevBy.get(a.memberId) ?? null }));

    const improved = withDelta
      .filter((a) => a.delta !== null && a.delta > 0 && a.previous)
      .sort((x, y) => y.delta! - x.delta! || (y.overall ?? 0) - (x.overall ?? 0))
      .slice(0, 3)
      .map((a) => ({ memberId: a.memberId, name: a.name, rankChange: a.delta!, move: biggestMove(a.previous!, a, 'up'), afterCoaching: coached.has(a.memberId) }));

    let support: { memberId: string; name: string; queue: string | null; move: ReturnType<typeof biggestMove>; longSilenceCalls: number }[] = [];
    if (supervisor) {
      const slipped = withDelta.filter((a) => a.previous && biggestMove(a.previous, a, 'down')).sort((x, y) => biggestMove(y.previous!, y, 'down')!.change - biggestMove(x.previous!, x, 'down')!.change).slice(0, 2);
      support = await this.db.withTenantTx(ctx, async (tx) => {
        const out = [];
        for (const a of slipped) {
          const ts = await rows<{ lines: TranscriptLine[] }>(tx, sql`select t.lines from call_transcript t join call_record c on c.id = t.call_id
            where c.agent_id = ${a.memberId} and c.started_at >= ${b.from.toISOString()} and c.started_at < ${b.to.toISOString()} order by c.started_at desc limit 60`);
          const longSilenceCalls = ts.filter((t) => deriveFlags(t.lines, null).some((x) => x.kind === 'long_silence')).length;
          out.push({ memberId: a.memberId, name: a.name, queue: a.team, move: biggestMove(a.previous!, a, 'down'), longSilenceCalls });
        }
        return out;
      });
    }

    const me = ctx.memberId ?? null;
    const list = supervisor && f.all ? withDelta : withDelta.filter((a) => a.rank <= TOP_VISIBLE || a.memberId === me);
    const { held, recent } = await this.db.withTenantTx(ctx, async (tx) => {
      const mine = await rows<{ member_id: string; name: string; icon: string | null }>(tx, sql`select distinct on (a.member_id, a.badge_id) a.member_id, b.name, b.icon
        from badge_award a join badge b on b.id = a.badge_id order by a.member_id, a.badge_id, a.awarded_at desc`);
      const latest = await rows<{ member_id: string; badge: string; awarded_at: string }>(tx, sql`select a.member_id, b.name as badge, a.awarded_at
        from badge_award a join badge b on b.id = a.badge_id order by a.awarded_at desc limit 6`);
      return { held: mine, recent: latest };
    });
    const badgesOf = (id: string) => held.filter((h) => h.member_id === id).map((h) => ({ name: h.name, icon: h.icon }));
    const nameOf = new Map(now.map((a) => [a.memberId, a.name]));
    const rowsOut = list.map((a) => ({
      rank: a.rank, rankChange: a.delta, memberId: a.memberId, name: a.name, team: a.team, calls: a.calls, ahtSeconds: a.ahtSeconds, qa: a.qa, csat: a.csat, adherence: a.adherence, overall: a.overall,
      badges: badgesOf(a.memberId),
    }));
    return {
      period: f.period, from: b.from.toISOString(), to: b.to.toISOString(), agentCount: scoped.length, weights: cfg.weights, callsPerDay: cfg.callsPerDay,
      coverage: { adherence: cfg.adherence }, supervisor, teams, viewerMemberId: me,
      rows: rowsOut, shown: rowsOut.length, improved, support,
      recentBadges: recent.map((r) => ({ memberId: r.member_id, name: nameOf.get(r.member_id) ?? 'Former member', badge: r.badge, awardedAt: r.awarded_at })),
      team: { callsTopTen: ranked.filter((a) => a.rank <= TOP_VISIBLE).reduce((sum, a) => sum + a.calls, 0), ...stats },
    };
  }
}
