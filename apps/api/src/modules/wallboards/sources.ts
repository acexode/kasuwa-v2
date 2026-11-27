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

export type Metrics = Pick<WallboardSnapshot, 'callsWaiting' | 'longestWaitSeconds' | 'asaSeconds' | 'ahtSeconds' | 'slaPercent' | 'abandonPercent' | 'callsToday' | 'answeredToday'>;

/** Metrics from Kasuwa's own call records, since midnight UTC. RLS limits them to what the viewer may see. */
export async function computedMetrics(tx: Tx, scope: BoardScope, now = new Date()): Promise<Metrics> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const recent = new Date(now.getTime() - 30 * 60_000).toISOString();
  const r = await row<{ total: number; answered: number; missed: number; inbound: number; inbound_answered: number; asa: string | null; aht: string | null; in_sla: number; waiting: number; longest: string | null }>(tx, sql`
    select count(*)::int as total,
           count(*) filter (where answered_at is not null)::int as answered,
           count(*) filter (where status = 'MISSED')::int as missed,
           count(*) filter (where direction = 'INBOUND')::int as inbound,
           count(*) filter (where direction = 'INBOUND' and answered_at is not null)::int as inbound_answered,
           avg(wait_seconds) filter (where direction = 'INBOUND' and answered_at is not null) as asa,
           avg(talk_seconds) filter (where answered_at is not null and status = 'ENDED') as aht,
           count(*) filter (where direction = 'INBOUND' and answered_at is not null and wait_seconds <= ${scope.slaSeconds})::int as in_sla,
           count(*) filter (where direction = 'INBOUND' and status = 'RINGING' and answered_at is null and started_at > ${recent})::int as waiting,
           max(extract(epoch from (${now.toISOString()}::timestamptz - started_at))) filter (where direction = 'INBOUND' and status = 'RINGING' and answered_at is null and started_at > ${recent}) as longest
    from call_record where deleted_at is null and started_at >= ${start}
      and (${scope.programmeId}::uuid is null or programme_id = ${scope.programmeId}::uuid) and (${scope.campaign}::text is null or campaign = ${scope.campaign})`);
  const x = r!;
  return {
    callsWaiting: x.waiting,
    longestWaitSeconds: Math.round(Number(x.longest ?? 0)),
    asaSeconds: x.asa === null ? null : Math.round(Number(x.asa)),
    ahtSeconds: x.aht === null ? null : Math.round(Number(x.aht)),
    slaPercent: pct(x.in_sla, x.inbound_answered + x.missed),
    abandonPercent: pct(x.missed, x.inbound),
    callsToday: x.total,
    answeredToday: x.answered,
  };
}

export class ComputedSource implements WallboardSource {
  readonly id = 'computed';
  async snapshot(tx: Tx, scope: BoardScope): Promise<WallboardSnapshot> {
    const m = await computedMetrics(tx, scope);
    const list = await rows<{ external_agent_id: string; member_id: string | null; state: AgentState; campaign: string | null; since: string }>(tx, sql`
      select external_agent_id, member_id, state, campaign, since from telephony_agent where (${scope.campaign}::text is null or campaign = ${scope.campaign} or campaign is null) order by external_agent_id`);
    const byState = emptyStates();
    for (const a of list) byState[a.state] = (byState[a.state] ?? 0) + 1;
    return {
      at: new Date().toISOString(),
      source: this.id,
      ...m,
      agents: { total: list.length, byState, list: list.map((a) => ({ externalAgentId: a.external_agent_id, memberId: a.member_id, state: a.state, campaign: a.campaign, since: new Date(a.since).toISOString() })) },
      coverage: { waiting: 'computed', asa: 'computed', aht: 'computed', sla: 'computed', abandon: 'computed', agents: 'computed' },
    };
  }
}
