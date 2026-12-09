import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { TransactionalMail } from '../messaging/transactional/transactional';

export const SUMMARY_DEFAULT_HOUR = 7;

export type SummarySettings = { on?: boolean; hour?: number };

/** The member's local calendar date and hour; null for an unknown zone. Pure, exported for tests. */
export function localDayAndHour(timeZone: string, now: Date): { day: string; hour: number } | null {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
    return { day: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) };
  } catch { return null; }
}

/** The local day to claim when this member's summary is due now: switched on and the local hour has reached their chosen hour. */
export function summaryDue(s: SummarySettings | undefined, timeZone: string, now: Date): { day: string } | null {
  if (!s?.on) return null;
  const at = localDayAndHour(timeZone, now);
  if (!at) return null;
  const hour = Number.isInteger(s.hour) ? (s.hour as number) : SUMMARY_DEFAULT_HOUR;
  // `>=` so a missed hourly tick (deploy, outage) still sends later the same day; the claim row prevents repeats.
  return at.hour >= hour ? { day: at.day } : null;
}

type MemberRow = { member_id: string; email: string; locale: string | null; time_zone: string; summary: SummarySettings | null; workspace: string };

/** Opt-in "one email instead of many": what needs the member's attention, sent once a day at their chosen hour. */
@Injectable()
export class DailySummaryService {
  private readonly log = new Logger('DailySummary');
  constructor(private readonly db: DbService, private readonly mail: TransactionalMail) {}

  /** Sends every summary that is due in this workspace. Returns how many emails went out. */
  async runForTenant(tenantId: string, now: Date = new Date()): Promise<number> {
    const ctx = systemContext(tenantId);
    const members = await this.db.withTenantTx(ctx, (tx) => rows<MemberRow>(tx, sql`
      select m.id as member_id, u.email, u.locale, u.time_zone, (u.preferences #> '{notifications,summary}') as summary, t.name as workspace
      from tenant_member m join "user" u on u.id = m.user_id join tenant t on t.id = m.tenant_id
      where m.tenant_id = ${tenantId} and m.status = 'active' and (u.preferences #>> '{notifications,summary,on}') = 'true'`));
    const base = (process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '');
    const at = now.toISOString();
    let sent = 0;
    for (const m of members) {
      const due = summaryDue(m.summary ?? undefined, m.time_zone, now);
      if (!due) continue;
      try {
        const items = await this.db.withTenantTx(ctx, async (tx) => {
          const notes = await rows<{ title: string; body: string }>(tx, sql`
            select title, body from notification where member_id = ${m.member_id} and created_at > ${at}::timestamptz - interval '24 hours' order by created_at desc limit 15`);
          const tasks = await rows<{ title: string; due_at: string }>(tx, sql`
            select title, due_at from task where assignee_id = ${m.member_id} and deleted_at is null and status <> 'DONE' and due_at is not null
              and due_at < ${at}::timestamptz + interval '24 hours' order by due_at limit 10`);
          return [
            ...tasks.map((t) => ({ title: t.title || 'Untitled task', body: `Due ${new Date(t.due_at).toISOString().slice(0, 10)}` })),
            ...notes.map((n) => ({ title: n.title, body: n.body })),
          ];
        });
        if (!items.length) continue;
        const claim = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`
          insert into daily_summary_sent (tenant_id, member_id, sent_on, item_count) values (${tenantId}, ${m.member_id}, ${due.day}::date, ${items.length})
          on conflict do nothing returning member_id`));
        if (!claim) continue;
        try {
          await this.mail.send('digest', m.email, m.locale ?? undefined, { workspace: m.workspace, url: base, items });
        } catch (e) {
          // Release the claim so the next hourly tick retries.
          await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from daily_summary_sent where member_id = ${m.member_id} and sent_on = ${due.day}::date`));
          throw e;
        }
        sent += 1;
      } catch (e) {
        this.log.error(`summary for member ${m.member_id} failed: ${(e as Error).message}`);
      }
    }
    return sent;
  }
}
