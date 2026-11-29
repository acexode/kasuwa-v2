import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

/** The Calls screen: one query for the period's figures, the tab counts and the page of rows, so they always agree. */

export const OverviewQuery = z.object({
  range: z.enum(['today', 'yesterday', '7d', '30d']).default('today'),
  tab: z.enum(['all', 'missed', 'voicemail', 'outbound', 'recorded']).default('all'),
  q: z.string().trim().max(80).optional(),
  queue: z.string().max(120).optional(),
  agent: z.string().uuid().optional(),
  outcome: z.string().max(120).optional(),
  duration: z.enum(['short', 'medium', 'long']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type OverviewQueryT = z.infer<typeof OverviewQuery>;

const TZ = 'Africa/Lagos';
/** Inbound calls answered within this many seconds count towards the service level. */
export const SERVICE_LEVEL_SECONDS = 20;

/** Pure: the period as SQL-ready bounds, in the workspace's time zone. Built from constants only, never from input. */
export function rangeBounds(range: OverviewQueryT['range']): { fromSql: string; toSql: string } {
  const day = `date_trunc('day', now() at time zone '${TZ}')`;
  const at = (expr: string) => `(${expr}) at time zone '${TZ}'`;
  switch (range) {
    case 'today': return { fromSql: at(day), toSql: at(`${day} + interval '1 day'`) };
    case 'yesterday': return { fromSql: at(`${day} - interval '1 day'`), toSql: at(day) };
    case '7d': return { fromSql: at(`${day} - interval '6 day'`), toSql: at(`${day} + interval '1 day'`) };
    case '30d': return { fromSql: at(`${day} - interval '29 day'`), toSql: at(`${day} + interval '1 day'`) };
  }
}

type Row = {
  id: string; direction: string; status: string; started_at: string | null; answered_at: string | null; from_number: string | null; to_number: string | null;
  talk_seconds: number | null; wait_seconds: number | null; duration_seconds: number | null; campaign: string | null; queue: string | null; carrier: string | null; wrap_seconds: number | null; disposition_label: string | null; disposition_code: string | null;
  recording_ref: string | null; agent_id: string | null; agent_name: string | null; person_name: string | null; qa_score: string | null;
};

export type CallResult = 'ANSWERED' | 'MISSED' | 'VOICEMAIL' | 'NO_ANSWER' | 'RINGING';

/** Pure: the result pill. Voicemail is read from the disposition; the platform has no separate voicemail status. */
export function resultOf(r: { direction: string; status: string; answered_at: string | null; disposition_code: string | null }): CallResult {
  if (/^voicemail/i.test(r.disposition_code ?? '')) return 'VOICEMAIL';
  if (r.answered_at || r.status === 'ANSWERED') return 'ANSWERED';
  if (r.status === 'RINGING') return 'RINGING';
  return r.direction === 'INBOUND' ? 'MISSED' : 'NO_ANSWER';
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const round = (v: unknown): number | null => (num(v) === null ? null : Math.round(num(v)!));

@Injectable()
export class CallsOverviewService {
  constructor(private readonly db: DbService) {}

  async overview(ctx: RequestContext, raw: unknown) {
    const f = OverviewQuery.parse(raw);
    const { fromSql, toSql } = rangeBounds(f.range);
    const answered = sql`(c.answered_at is not null or c.status = 'ANSWERED')`;
    const voicemail = sql`coalesce(c.disposition_code, '') ilike 'voicemail%'`;
    const missed = sql`(c.direction = 'INBOUND' and not ${answered} and c.status <> 'RINGING' and not ${voicemail})`;
    const filters = [sql`true`];
    if (f.q) {
      const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      filters.push(sql`(c.from_number ilike ${like} or c.to_number ilike ${like} or concat_ws(' ', p.name->>'firstName', p.name->>'lastName') ilike ${like})`);
    }
    if (f.queue) filters.push(sql`coalesce(c.queue, c.campaign) = ${f.queue}`);
    if (f.agent) filters.push(sql`c.agent_id = ${f.agent}`);
    if (f.outcome) filters.push(sql`c.disposition_label = ${f.outcome}`);
    if (f.duration === 'short') filters.push(sql`coalesce(c.talk_seconds, 0) < 120`);
    if (f.duration === 'medium') filters.push(sql`coalesce(c.talk_seconds, 0) between 120 and 479`);
    if (f.duration === 'long') filters.push(sql`coalesce(c.talk_seconds, 0) >= 480`);
    const tabSql = { all: sql`true`, missed, voicemail, outbound: sql`c.direction = 'OUTBOUND'`, recorded: sql`c.recording_ref is not null` }[f.tab];
    const where = sql.join(filters, sql` and `);
    const period = sql.raw(`c.started_at >= ${fromSql} and c.started_at < ${toSql}`);

    return this.db.withTenantTx(ctx, async (tx) => {
      const from = sql`from call_record c left join person p on p.id = c.person_id left join tenant_member tm on tm.id = c.agent_id left join "user" u on u.id = tm.user_id
        where c.deleted_at is null and ${period}`;
      const s = (await row<Record<string, string | null>>(tx, sql`select
          count(*) as total,
          count(*) filter (where c.direction = 'INBOUND') as inbound,
          count(*) filter (where c.direction = 'OUTBOUND') as outbound,
          count(*) filter (where c.direction = 'INBOUND' and ${answered}) as inbound_answered,
          count(*) filter (where ${missed}) as missed,
          count(*) filter (where ${voicemail}) as voicemail,
          count(*) filter (where c.recording_ref is not null) as recorded,
          min(c.started_at) filter (where ${missed} and c.callback_at is null) as oldest_missed,
          count(*) filter (where ${missed} and c.callback_at is null) as to_return,
          avg(c.talk_seconds) filter (where ${answered} and c.talk_seconds is not null) as avg_talk,
          avg(c.wrap_seconds) filter (where c.wrap_seconds is not null) as avg_wrap,
          avg(c.wait_seconds) filter (where c.direction = 'INBOUND' and ${answered} and c.wait_seconds is not null) as avg_wait,
          count(*) filter (where c.direction = 'INBOUND' and ${answered} and c.wait_seconds <= ${SERVICE_LEVEL_SECONDS}) as in_sl
        ${from}`))!;
      const list = await rows<Row>(tx, sql`select c.id, c.direction, c.status, c.started_at, c.answered_at, c.from_number, c.to_number, c.talk_seconds, c.wait_seconds, c.duration_seconds,
          c.campaign, c.queue, c.carrier, c.wrap_seconds, c.disposition_label, c.disposition_code, c.recording_ref, c.agent_id, u.name as agent_name,
          nullif(concat_ws(' ', p.name->>'firstName', p.name->>'lastName'), '') as person_name,
          (select e.score::text from qa_evaluation e where e.call_id = c.id and e.status = 'SUBMITTED' order by e.submitted_at desc nulls last limit 1) as qa_score
        ${from} and ${where} and ${tabSql} order by c.started_at desc nulls last, c.id desc limit ${f.limit}`);
      const shown = await row<{ n: string }>(tx, sql`select count(*) as n ${from} and ${where} and ${tabSql}`);
      const queues = await rows<{ campaign: string }>(tx, sql`select distinct coalesce(c.queue, c.campaign) as campaign ${from} and coalesce(c.queue, c.campaign) is not null order by 1`);
      const agents = await rows<{ id: string; name: string }>(tx, sql`select distinct c.agent_id as id, u.name ${from} and c.agent_id is not null and u.name is not null order by u.name`);
      const outcomes = await rows<{ label: string }>(tx, sql`select distinct c.disposition_label as label ${from} and c.disposition_label is not null order by 1`);
      const inbound = Number(s.inbound);
      const inboundAnswered = Number(s.inbound_answered);
      return {
        range: f.range,
        stats: {
          total: Number(s.total), inbound, outbound: Number(s.outbound), inboundAnswered,
          answeredPct: inbound ? Math.round((inboundAnswered / inbound) * 1000) / 10 : null,
          missedToReturn: Number(s.to_return), oldestMissedAt: s.oldest_missed ? toIso(s.oldest_missed) : null,
          avgTalkSeconds: round(s.avg_talk), avgWrapSeconds: round(s.avg_wrap), avgWaitSeconds: round(s.avg_wait),
          serviceLevelPct: inbound ? Math.round((Number(s.in_sl) / inbound) * 100) : null, serviceLevelSeconds: SERVICE_LEVEL_SECONDS,
        },
        tabs: { all: Number(s.total), missed: Number(s.missed), voicemail: Number(s.voicemail), outbound: Number(s.outbound), recorded: Number(s.recorded) },
        total: Number(shown!.n),
        queues: queues.map((q) => q.campaign), outcomes: outcomes.map((o) => o.label), agents,
        rows: list.map((r) => ({
          id: r.id, direction: r.direction, result: resultOf(r), startedAt: r.started_at ? toIso(r.started_at) : null,
          number: r.direction === 'INBOUND' ? r.from_number : r.to_number, contactName: r.person_name,
          agentId: r.agent_id, agentName: r.agent_name, queue: r.queue ?? r.campaign, carrier: r.carrier, talkSeconds: r.talk_seconds, wrapSeconds: r.wrap_seconds, waitSeconds: r.wait_seconds,
          outcome: r.disposition_label, hasRecording: r.recording_ref !== null, qaScore: r.qa_score === null ? null : Math.round(Number(r.qa_score)),
        })),
      };
    });
  }
}
