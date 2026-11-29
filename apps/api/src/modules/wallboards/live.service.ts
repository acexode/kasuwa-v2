import { Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { CcQueuesService } from '../telephony/cc-queues.service';

/** The in-app Wallboard: one read for the headline figures, the queue table, agent states and what needs a supervisor. */

export type FloorState = 'AVAILABLE' | 'ON_CALL' | 'WRAP_UP' | 'BREAK' | 'OFFLINE';
export const FLOOR_STATES: FloorState[] = ['AVAILABLE', 'ON_CALL', 'WRAP_UP', 'BREAK', 'OFFLINE'];

/** Minutes a break may last before the wallboard flags it. */
export const BREAK_ALLOWED_MINUTES = 15;
/** A call longer than this is flagged as a long call. */
export const LONG_CALL_SECONDS = 15 * 60;
/** Abandon-rate target shown under the Abandoned figure (percent). */
export const ABANDON_TARGET_PCT = 4;

const TZ = 'Africa/Lagos';
const DAY = sql.raw(`(date_trunc('day', now() at time zone '${TZ}') at time zone '${TZ}')`);
const DAY_LAST_WEEK = sql.raw(`((date_trunc('day', now() at time zone '${TZ}') - interval '7 day') at time zone '${TZ}')`);
const DAY_LAST_WEEK_END = sql.raw(`((date_trunc('day', now() at time zone '${TZ}') - interval '6 day') at time zone '${TZ}')`);

type TelState = 'OFFLINE' | 'AVAILABLE' | 'DIALING' | 'ON_CALL' | 'WRAP_UP';

/** Pure: the one state an agent is shown in. Presence "away" while not on a call is a break; a signed-in agent the dialler does not know is available. */
export function floorState(tel: TelState | null, presence: 'ONLINE' | 'AWAY' | 'OFFLINE' | null): FloorState {
  if (tel === 'ON_CALL' || tel === 'DIALING') return 'ON_CALL';
  if (tel === 'WRAP_UP') return 'WRAP_UP';
  if (presence === 'AWAY') return 'BREAK';
  if (tel === 'AVAILABLE' || presence === 'ONLINE') return 'AVAILABLE';
  return 'OFFLINE';
}

const ORDER: Record<FloorState, number> = { ON_CALL: 0, BREAK: 1, WRAP_UP: 2, AVAILABLE: 3, OFFLINE: 4 };

export type FloorAgent = { memberId: string; name: string; state: FloorState; sinceSeconds: number; queue: string | null; callsToday: number; ahtSeconds: number | null; contact: string | null };
export type AttentionItem = {
  kind: 'queue_under_target' | 'break_over' | 'long_call';
  severity: 'critical' | 'warning';
  data: Record<string, string | number | null>;
  /** What the supervisor can do about it from here. */
  action: { kind: 'move_agents'; count: number } | { kind: 'message'; memberId: string } | { kind: 'listen_in' } | null;
};

/** Pure: the items a supervisor should look at, most urgent first. */
export function attentionItems(
  queues: { name: string; waiting: number; oldestWaitSeconds: number; free: number; serviceLevelPct: number | null; slTargetPct: number }[],
  agents: FloorAgent[],
  now = Date.now(),
): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const q of queues) {
    if (q.serviceLevelPct === null || q.serviceLevelPct >= q.slTargetPct || q.waiting === 0) continue;
    const donor = queues.filter((o) => o.name !== q.name && o.free > 0).sort((a, b) => b.free - a.free)[0];
    out.push({
      kind: 'queue_under_target', severity: 'critical',
      data: { queue: q.name, sl: q.serviceLevelPct, target: q.slTargetPct, oldestSeconds: q.oldestWaitSeconds, free: q.free },
      action: donor ? { kind: 'move_agents', count: Math.min(2, donor.free) } : null,
    });
  }
  for (const a of agents) {
    if (a.state === 'BREAK' && a.sinceSeconds > BREAK_ALLOWED_MINUTES * 60) {
      out.push({
        kind: 'break_over', severity: 'critical',
        data: { name: a.name, overMinutes: Math.round(a.sinceSeconds / 60 - BREAK_ALLOWED_MINUTES), startedAt: new Date(now - a.sinceSeconds * 1000).toISOString(), allowed: BREAK_ALLOWED_MINUTES },
        action: { kind: 'message', memberId: a.memberId },
      });
    }
  }
  for (const a of agents) {
    if (a.state === 'ON_CALL' && a.sinceSeconds > LONG_CALL_SECONDS) {
      out.push({ kind: 'long_call', severity: 'warning', data: { name: a.name, seconds: a.sinceSeconds, queue: a.queue, contact: a.contact }, action: { kind: 'listen_in' } });
    }
  }
  return out;
}

const num = (v: unknown): number => Number(v ?? 0);
const pct = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

@Injectable()
export class WallboardLiveService {
  constructor(
    private readonly db: DbService,
    private readonly queues: CcQueuesService,
    private readonly permissions: PermissionService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  async live(ctx: RequestContext, queueId?: string) {
    const overview = await this.queues.overview(ctx);
    const all = overview.queues;
    const picked = queueId ? all.filter((q) => q.id === queueId) : all;
    if (queueId && !picked.length) throw notFound('Queue not found');
    const names = picked.map((q) => q.name);

    const data = await this.db.withTenantTx(ctx, async (tx) => {
      const scope = queueId ? sql`c.campaign in (${sql.join(names.map((n) => sql`${n}`), sql`, `)})` : sql`true`;
      const today = await row<Record<string, string | null>>(tx, sql`select
          count(*) filter (where c.direction = 'INBOUND') as offered,
          count(*) filter (where c.direction = 'INBOUND' and c.answered_at is not null) as answered,
          count(*) filter (where c.direction = 'INBOUND' and c.answered_at is null and c.status <> 'RINGING' and coalesce(c.disposition_code, '') not ilike 'voicemail%') as abandoned,
          count(*) filter (where c.direction = 'INBOUND' and c.answered_at is not null and c.wait_seconds <= coalesce(q.sl_target_seconds, 20)) as in_sl,
          avg(c.talk_seconds) filter (where c.answered_at is not null and c.talk_seconds is not null) as aht
        from call_record c left join routing_queue q on q.name = c.campaign
        where c.deleted_at is null and c.started_at >= ${DAY} and ${scope}`);
      const last = await row<{ aht: string | null }>(tx, sql`select avg(c.talk_seconds) filter (where c.answered_at is not null and c.talk_seconds is not null) as aht
        from call_record c where c.deleted_at is null and c.started_at >= ${DAY_LAST_WEEK} and c.started_at < ${DAY_LAST_WEEK_END} and ${scope}`);
      const spark = await rows<{ campaign: string; b: number; offered: string; ok: string }>(tx, sql`select c.campaign, floor(extract(epoch from (now() - c.started_at)) / 1800)::int as b,
          count(*) as offered, count(*) filter (where c.answered_at is not null and c.wait_seconds <= coalesce(q.sl_target_seconds, 20)) as ok
        from call_record c left join routing_queue q on q.name = c.campaign
        where c.direction = 'INBOUND' and c.deleted_at is null and c.started_at >= now() - interval '3 hours' and c.started_at <= now() and c.campaign is not null
        group by 1, 2`);
      const stats = await rows<{ agent_id: string; calls: string; aht: string | null }>(tx, sql`select agent_id, count(*) filter (where answered_at is not null) as calls,
          avg(talk_seconds) filter (where answered_at is not null and talk_seconds is not null) as aht
        from call_record where deleted_at is null and started_at >= ${DAY} and agent_id is not null group by agent_id`);
      const people = await rows<{ member_id: string; name: string; t_state: TelState | null; t_since: string | null; queue: string | null; presence: 'ONLINE' | 'AWAY' | 'OFFLINE' | null; presence_at: string | null }>(tx, sql`
        select tm.id as member_id, coalesce(nullif(u.name, ''), u.email) as name, ta.state as t_state, ta.since as t_since,
          coalesce(ta.campaign, (select q.name from routing_queue_member m join routing_queue q on q.id = m.queue_id where m.member_id = tm.id order by q.name limit 1)) as queue,
          p.presence, p.presence_at
        from tenant_member tm join "user" u on u.id = tm.user_id
        left join lateral (select state, since, campaign from telephony_agent a where a.member_id = tm.id order by since desc limit 1) ta on true
        left join agent_routing_profile p on p.member_id = tm.id
        where tm.status = 'active' and (ta.state is not null or exists (select 1 from routing_queue_member m where m.member_id = tm.id))`);
      const active = await rows<{ agent_id: string; contact: string | null }>(tx, sql`select distinct on (c.agent_id) c.agent_id, nullif(concat_ws(' ', p.name->>'firstName', p.name->>'lastName'), '') as contact
        from call_record c left join person p on p.id = c.person_id where c.agent_id is not null and c.ended_at is null and c.answered_at is not null and c.deleted_at is null order by c.agent_id, c.started_at desc`);
      return { today: today!, lastAht: last?.aht ?? null, spark, stats, people, active };
    });

    const now = Date.now();
    const statBy = new Map(data.stats.map((s) => [s.agent_id, s]));
    const contactBy = new Map(data.active.map((a) => [a.agent_id, a.contact]));
    let agents: FloorAgent[] = data.people.map((p) => {
      const state = floorState(p.t_state, p.presence);
      const since = state === 'BREAK' ? p.presence_at : p.t_since ?? p.presence_at;
      const st = statBy.get(p.member_id);
      return {
        memberId: p.member_id, name: p.name, state, sinceSeconds: since ? Math.max(0, Math.round((now - new Date(toIso(since)).getTime()) / 1000)) : 0,
        queue: p.queue, callsToday: num(st?.calls), ahtSeconds: st?.aht == null ? null : Math.round(num(st.aht)), contact: contactBy.get(p.member_id) ?? null,
      };
    });
    if (queueId) agents = agents.filter((a) => a.queue && names.includes(a.queue));
    agents.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.sinceSeconds - a.sinceSeconds || a.name.localeCompare(b.name));

    const byState = Object.fromEntries(FLOOR_STATES.map((s) => [s, agents.filter((a) => a.state === s).length])) as Record<FloorState, number>;
    const onCallBy = (queue: string, state: FloorState) => agents.filter((a) => a.queue === queue && a.state === state).length;
    const sparkBy = new Map<string, (number | null)[]>();
    for (const q of picked) {
      const pts: (number | null)[] = Array.from({ length: 6 }, () => null);
      for (const s of data.spark.filter((x) => x.campaign === q.name)) if (s.b >= 0 && s.b < 6) pts[5 - s.b] = Math.round((num(s.ok) / num(s.offered)) * 100);
      sparkBy.set(q.id, pts);
    }
    const oldest = picked.filter((q) => q.waiting > 0).sort((a, b) => b.oldestWaitSeconds - a.oldestWaitSeconds)[0];
    const offered = num(data.today.offered);
    const answered = num(data.today.answered);
    const abandoned = num(data.today.abandoned);
    const targets = picked.map((q) => `${q.slTargetPct}/${q.slTargetSeconds}`);
    const mode = [...new Set(targets)].sort((a, b) => targets.filter((t) => t === b).length - targets.filter((t) => t === a).length)[0] ?? '80/20';
    const [tp, ts] = mode.split('/').map(Number) as [number, number];
    const aht = data.today.aht == null ? null : Math.round(num(data.today.aht));
    const lastAht = data.lastAht == null ? null : Math.round(num(data.lastAht));

    return {
      at: new Date().toISOString(),
      updateEverySeconds: 5,
      queueOptions: all.map((q) => ({ id: q.id, name: q.name })),
      waiting: { count: picked.reduce((n, q) => n + q.waiting, 0), oldestSeconds: oldest?.oldestWaitSeconds ?? 0, oldestQueue: oldest?.name ?? null },
      serviceLevel: { pct: offered ? Math.round((num(data.today.in_sl) / offered) * 100) : null, targetPct: tp, targetSeconds: ts },
      answered: { answered, offered },
      abandoned: { pct: pct(abandoned, offered), count: abandoned, targetPct: ABANDON_TARGET_PCT },
      avgHandle: { seconds: aht, lastWeekSeconds: lastAht },
      queues: picked.map((q) => ({
        id: q.id, name: q.name, waiting: q.waiting, oldestSeconds: q.oldestWaitSeconds, free: q.free, onCall: onCallBy(q.name, 'ON_CALL'), wrap: onCallBy(q.name, 'WRAP_UP'),
        serviceLevelPct: q.serviceLevelPct, slTargetPct: q.slTargetPct, spark: sparkBy.get(q.id) ?? [],
      })),
      agents: { signedIn: agents.length - byState.OFFLINE, rostered: agents.length, byState },
      floor: agents,
      attention: attentionItems(picked, agents, now),
    };
  }

  /** Nudges an agent from the wallboard (an in-app notification); supervisors only. */
  async nudge(ctx: RequestContext, memberId: string, kind: 'break_over'): Promise<{ sent: boolean }> {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    const exists = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from tenant_member where id = ${memberId} and status = 'active'`));
    if (!exists) throw notFound('Agent not found');
    if (!this.notifications) return { sent: false };
    await this.notifications.notify(ctx.tenantId, {
      memberIds: [memberId], type: 'wallboard.nudge',
      title: kind === 'break_over' ? 'Your break has run over, please sign back in to the queues' : 'Your supervisor sent a nudge',
      link: '/calls',
    });
    return { sent: true };
  }
}
