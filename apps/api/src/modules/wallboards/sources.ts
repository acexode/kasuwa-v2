import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import type { AgentState } from '../telephony/provider';

/** `WallboardSource` port: where a wallboard's numbers come from. Drivers: `computed` (Kasuwa call records) and `dialler`. */
export const WALLBOARD_SOURCES = Symbol('WALLBOARD_SOURCES');

export type Coverage = 'live' | 'computed' | 'unavailable';
export type WallboardAgent = { externalAgentId: string; memberId: string | null; name?: string; state: AgentState; campaign: string | null; since: string | null };
export type WallboardSnapshot = {
  at: string;
  source: string;
  callsWaiting: number;
  longestWaitSeconds: number;
  asaSeconds: number | null;
  ahtSeconds: number | null;
  slaPercent: number | null;
  /** Target the service level is measured against: the queue's own, or the most common one across queues. */
  slaTarget: { pct: number; seconds: number };
  abandonPercent: number | null;
  callsToday: number;
  answeredToday: number;
  agents: { total: number; byState: Record<AgentState, number>; list: WallboardAgent[] };
  coverage: Record<string, Coverage>;
};

export type BoardScope = { tenantId: string; programmeId: string | null; campaign: string | null; slaSeconds: number };

export type WallboardSource = {
  id: string;
  snapshot(tx: Tx, scope: BoardScope): Promise<WallboardSnapshot>;
};

export const emptyStates = (): Record<AgentState, number> => ({ OFFLINE: 0, AVAILABLE: 0, DIALING: 0, ON_CALL: 0, WRAP_UP: 0 });

const pct = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

export type Metrics = Pick<WallboardSnapshot, 'callsWaiting' | 'longestWaitSeconds' | 'asaSeconds' | 'ahtSeconds' | 'slaPercent' | 'slaTarget' | 'abandonPercent' | 'callsToday' | 'answeredToday'>;

const TZ = 'Africa/Lagos';

/** Midnight in the workspace's time zone, the same "today" the in-app Wallboard uses. */
function localDayStart(now: Date): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now); // YYYY-MM-DD
  return new Date(`${day}T00:00:00+01:00`); // West Africa Time has no daylight saving
}

/** Metrics from Kasuwa's own call records since local midnight. Each call is judged against its own queue's service-level target. RLS limits them to what the viewer may see. */
export async function computedMetrics(tx: Tx, scope: BoardScope, now = new Date()): Promise<Metrics> {
  const start = localDayStart(now).toISOString();
  const recent = new Date(now.getTime() - 30 * 60_000).toISOString();
  const targets = await rows<{ pct: number; seconds: number }>(tx, sql`select sl_target_pct as pct, sl_target_seconds as seconds from routing_queue
    where (${scope.campaign}::text is null or name = ${scope.campaign}) group by 1, 2 order by count(*) desc, 1 desc, 2 limit 1`);
  const slaTarget = targets[0] ? { pct: targets[0].pct, seconds: targets[0].seconds } : { pct: 80, seconds: scope.slaSeconds };
  const r = await row<{ total: number; answered: number; missed: number; inbound: number; inbound_answered: number; asa: string | null; aht: string | null; in_sla: number; waiting: number; longest: string | null }>(tx, sql`
    select count(*)::int as total,
           count(*) filter (where c.answered_at is not null)::int as answered,
           count(*) filter (where c.status = 'MISSED')::int as missed,
           count(*) filter (where c.direction = 'INBOUND')::int as inbound,
           count(*) filter (where c.direction = 'INBOUND' and c.answered_at is not null)::int as inbound_answered,
           avg(c.wait_seconds) filter (where c.direction = 'INBOUND' and c.answered_at is not null) as asa,
           avg(c.talk_seconds) filter (where c.answered_at is not null and c.status = 'ENDED') as aht,
           count(*) filter (where c.direction = 'INBOUND' and c.answered_at is not null and c.wait_seconds <= coalesce(q.sl_target_seconds, ${scope.slaSeconds}))::int as in_sla,
           count(*) filter (where c.direction = 'INBOUND' and c.status = 'RINGING' and c.answered_at is null and c.started_at > ${recent})::int as waiting,
           max(extract(epoch from (${now.toISOString()}::timestamptz - c.started_at))) filter (where c.direction = 'INBOUND' and c.status = 'RINGING' and c.answered_at is null and c.started_at > ${recent}) as longest
    from call_record c left join routing_queue q on q.name = c.campaign
    where c.deleted_at is null and c.started_at >= ${start}
      and (${scope.programmeId}::uuid is null or c.programme_id = ${scope.programmeId}::uuid) and (${scope.campaign}::text is null or c.campaign = ${scope.campaign})`);
  const x = r!;
  // Callers holding in a voice queue are conversations waiting for an agent; the in-app wallboard counts them the same way.
  const q = await row<{ n: number; oldest: string | null }>(tx, sql`select count(*)::int as n, max(extract(epoch from (${now.toISOString()}::timestamptz - coalesce(queued_at, created_at)))) as oldest
    from conversation where status = 'OPEN' and assignee_id is null and queue_id is not null and deleted_at is null`);
  return {
    callsWaiting: x.waiting + (q?.n ?? 0),
    longestWaitSeconds: Math.round(Math.max(Number(x.longest ?? 0), Number(q?.oldest ?? 0))),
    asaSeconds: x.asa === null ? null : Math.round(Number(x.asa)),
    ahtSeconds: x.aht === null ? null : Math.round(Number(x.aht)),
    slaPercent: x.inbound ? Math.round((x.in_sla / x.inbound) * 100) : null, // whole percent, like the in-app Wallboard
    slaTarget,
    abandonPercent: pct(x.missed, x.inbound),
    callsToday: x.total,
    answeredToday: x.answered,
  };
}

export class ComputedSource implements WallboardSource {
  readonly id = 'computed';
  async snapshot(tx: Tx, scope: BoardScope): Promise<WallboardSnapshot> {
    const m = await computedMetrics(tx, scope);
    const list = await rows<{ external_agent_id: string; member_id: string | null; name: string | null; state: AgentState; campaign: string | null; since: string }>(tx, sql`
      select a.external_agent_id, a.member_id, nullif(u.name, '') as name, a.state, a.campaign, a.since from telephony_agent a
      left join tenant_member tm on tm.id = a.member_id left join "user" u on u.id = tm.user_id
      where (${scope.campaign}::text is null or a.campaign = ${scope.campaign} or a.campaign is null) order by a.external_agent_id`);
    const byState = emptyStates();
    for (const a of list) byState[a.state] = (byState[a.state] ?? 0) + 1;
    return {
      at: new Date().toISOString(),
      source: this.id,
      ...m,
      agents: { total: list.length, byState, list: list.map((a) => ({ externalAgentId: a.external_agent_id, memberId: a.member_id, ...(a.name ? { name: a.name } : {}), state: a.state, campaign: a.campaign, since: new Date(a.since).toISOString() })) },
      coverage: { waiting: 'computed', asa: 'computed', aht: 'computed', sla: 'computed', abandon: 'computed', agents: 'computed' },
    };
  }
}
