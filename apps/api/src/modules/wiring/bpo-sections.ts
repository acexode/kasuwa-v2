import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { renderPdf } from '../documents/pdf';
import { callingCodeOf } from '../marketing/broadcasts.service';
import type { ClientReport, UsageStatement } from '../portal/ports';

/**
 * Report and usage-statement data for the BPO client portal. Everything is read from the programme's own rows
 * (`programme_id = ...`); nothing here widens a query beyond the programme the caller was granted.
 */

export const REPORT_KINDS = ['sla', 'qa', 'volumes'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (k: string): k is ReportKind => (REPORT_KINDS as readonly string[]).includes(k);
export const isPeriod = (p: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);

const TITLES: Record<ReportKind, string> = { sla: 'SLA summary', qa: 'QA summary', volumes: 'Contact volumes by channel and disposition' };

/** [start, end) of a YYYY-MM period in UTC. */
export function periodRange(period: string): { start: string; end: string } {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1)).toISOString(), end: new Date(Date.UTC(y, m, 1)).toISOString() };
}

/** The current month and the two before it, newest first. */
export function recentPeriods(now = new Date(), count = 3): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

export function listReports(programmeId: string, now = new Date()): ClientReport[] {
  const base = `/api/v1/portal/bpo/programmes/${programmeId}/reports`;
  return recentPeriods(now).flatMap((period) => REPORT_KINDS.map((kind) => ({
    id: `${kind}:${period}`, kind, name: TITLES[kind], period,
    url: `${base}/${kind}/download?period=${period}&format=csv`, pdfUrl: `${base}/${kind}/download?period=${period}&format=pdf`,
  })));
}

type Table = { title: string; subtitle: string; columns: string[]; rows: string[][] };

const num = (v: unknown): number => Number(v ?? 0);
const round1 = (n: number): string => String(Math.round(n * 10) / 10);
const pct = (a: number, b: number): string => (b > 0 ? round1((a / b) * 100) : '-');

async function slaTable(tx: Tx, programmeId: string, period: string): Promise<string[][]> {
  const { start, end } = periodRange(period);
  const t = await row<Record<string, string | null>>(tx, sql`
    select count(*)::text as total, count(*) filter (where sla_breached)::text as breached, count(*) filter (where status in ('solved', 'closed'))::text as resolved,
      (avg(extract(epoch from (first_response_at - created_at)) / 60) filter (where first_response_at is not null))::text as first_min,
      (avg(extract(epoch from (solved_at - created_at)) / 3600) filter (where solved_at is not null))::text as solve_h
    from ticket where programme_id = ${programmeId} and deleted_at is null and merged_into_id is null and created_at >= ${start}::timestamptz and created_at < ${end}::timestamptz`);
  const c = await row<Record<string, string | null>>(tx, sql`
    select count(*) filter (where direction = 'INBOUND')::text as offered, count(*) filter (where direction = 'INBOUND' and answered_at is not null)::text as answered,
      (avg(wait_seconds) filter (where direction = 'INBOUND' and wait_seconds is not null))::text as wait_s
    from call_record where programme_id = ${programmeId} and deleted_at is null and coalesce(started_at, created_at) >= ${start}::timestamptz and coalesce(started_at, created_at) < ${end}::timestamptz`);
  const v = await row<Record<string, string | null>>(tx, sql`
    select count(*)::text as total, count(*) filter (where sla_breached)::text as breached from conversation
    where programme_id = ${programmeId} and deleted_at is null and created_at >= ${start}::timestamptz and created_at < ${end}::timestamptz`);
  const total = num(t?.total), breached = num(t?.breached), offered = num(c?.offered), answered = num(c?.answered), convs = num(v?.total), convBreached = num(v?.breached);
  return [
    ['Tickets', 'Created', String(total), 'count'],
    ['Tickets', 'Resolved', String(num(t?.resolved)), 'count'],
    ['Tickets', 'Within SLA', total ? pct(total - breached, total) : '-', 'percent'],
    ['Tickets', 'Average first response', t?.first_min ? round1(num(t.first_min)) : '-', 'minutes'],
    ['Tickets', 'Average time to resolve', t?.solve_h ? round1(num(t.solve_h)) : '-', 'hours'],
    ['Calls', 'Inbound offered', String(offered), 'count'],
    ['Calls', 'Inbound answered', String(answered), 'count'],
    ['Calls', 'Answer rate', pct(answered, offered), 'percent'],
    ['Calls', 'Average wait', c?.wait_s ? round1(num(c.wait_s)) : '-', 'seconds'],
    ['Messaging', 'Conversations', String(convs), 'count'],
    ['Messaging', 'Within SLA', convs ? pct(convs - convBreached, convs) : '-', 'percent'],
  ];
}

async function qaTable(tx: Tx, programmeId: string, period: string): Promise<string[][]> {
  const { start, end } = periodRange(period);
  const s = await row<Record<string, string | null>>(tx, sql`
    select count(*)::text as n, avg(score)::text as avg_score, count(*) filter (where passed)::text as passed, count(*) filter (where auto_failed)::text as auto_failed
    from qa_evaluation where programme_id = ${programmeId} and status = 'SUBMITTED' and score is not null and submitted_at >= ${start}::timestamptz and submitted_at < ${end}::timestamptz`);
  const byAgent = await rows<{ name: string | null; n: string; avg_score: string }>(tx, sql`
    select u.name, count(*)::text as n, avg(e.score)::text as avg_score from qa_evaluation e left join tenant_member m on m.id = e.agent_id left join "user" u on u.id = m.user_id
    where e.programme_id = ${programmeId} and e.status = 'SUBMITTED' and e.score is not null and e.submitted_at >= ${start}::timestamptz and e.submitted_at < ${end}::timestamptz
    group by u.name order by avg(e.score) desc`);
  const n = num(s?.n);
  const out: string[][] = [
    ['Programme', 'Evaluations', String(n), 'count'],
    ['Programme', 'Average score', s?.avg_score ? round1(num(s.avg_score)) : '-', 'points of 100'],
    ['Programme', 'Pass rate', pct(num(s?.passed), n), 'percent'],
    ['Programme', 'Automatic fails', String(num(s?.auto_failed)), 'count'],
  ];
  for (const a of byAgent) out.push(['Agent', a.name ?? 'Unassigned', round1(num(a.avg_score)), `average of ${a.n}`]);
  return out;
}

async function volumesTable(tx: Tx, programmeId: string, period: string): Promise<string[][]> {
  const { start, end } = periodRange(period);
  const calls = await rows<{ direction: string; disposition: string; n: string }>(tx, sql`
    select direction, coalesce(nullif(disposition_label, ''), nullif(disposition_code, ''), 'No disposition') as disposition, count(*)::text as n from call_record
    where programme_id = ${programmeId} and deleted_at is null and coalesce(started_at, created_at) >= ${start}::timestamptz and coalesce(started_at, created_at) < ${end}::timestamptz
    group by 1, 2 order by 1, 2`);
  const convs = await rows<{ channel: string; status: string; n: string }>(tx, sql`
    select channel, status, count(*)::text as n from conversation
    where programme_id = ${programmeId} and deleted_at is null and created_at >= ${start}::timestamptz and created_at < ${end}::timestamptz group by 1, 2 order by 1, 2`);
  return [
    ...calls.map((c): string[] => [`Voice (${c.direction.toLowerCase()})`, c.disposition, c.n]),
    ...convs.map((c): string[] => [c.channel.charAt(0) + c.channel.slice(1).toLowerCase(), `Conversation ${c.status.toLowerCase()}`, c.n]),
  ];
}

async function buildTable(db: DbService, tenantId: string, programmeId: string, kind: ReportKind, period: string): Promise<Table> {
  const columns = { sla: ['Area', 'Measure', 'Value', 'Unit'], qa: ['Scope', 'Measure', 'Value', 'Unit'], volumes: ['Channel', 'Disposition', 'Contacts'] }[kind];
  const build = { sla: slaTable, qa: qaTable, volumes: volumesTable }[kind];
  const rows = await db.withTenantTx(systemContext(tenantId), (tx) => build(tx, programmeId, period));
  return { title: TITLES[kind], subtitle: `Period ${period}`, columns, rows };
}

/** CSV cells starting with a formula character are prefixed so a spreadsheet never runs agent- or customer-supplied text. */
const csvCell = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (t: Table): string => [t.columns, ...t.rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

async function toPdf(t: Table): Promise<Buffer> {
  const out = await renderPdf({
    missing: [],
    blocks: [
      { type: 'heading', level: 1, text: t.title },
      { type: 'paragraph', text: t.subtitle, align: 'left', bold: false },
      { type: 'table', columns: t.columns.map((header, i) => ({ header, align: i >= 2 ? 'right' : 'left' })), rows: t.rows, footer: [] },
    ],
  }, { title: `${t.title} ${t.subtitle}` });
  return Buffer.from(out.bytes);
}

export async function reportFile(db: DbService, tenantId: string, programmeId: string, kind: string, period: string, format: string): Promise<{ filename: string; contentType: string; content: Buffer } | null> {
  if (!isReportKind(kind) || !isPeriod(period) || (format !== 'csv' && format !== 'pdf')) return null;
  const t = await buildTable(db, tenantId, programmeId, kind, period);
  const filename = `${kind}-report-${period}.${format}`;
  return format === 'csv'
    ? { filename, contentType: 'text/csv; charset=utf-8', content: Buffer.from('﻿' + toCsv(t), 'utf8') }
    : { filename, contentType: 'application/pdf', content: await toPdf(t) };
}

// ---- usage statement ---------------------------------------------------------------------------------------------------

type Line = UsageStatement['lines'][number];
const unpriced = (label: string, quantity: number, unit: string): Line => ({ label, quantity, unit, amountMinor: null, currencyCode: null });

/**
 * Billable usage for one programme and month. A line is priced only where Kasuwa holds rate data for it: tenant message
 * rates (`broadcast_rate`) for SMS and WhatsApp, and the credit price (`usage_config`) for AI usage. Calls, talk time and
 * conversations have no rate in the platform, so they are listed as quantities with amount null ("unpriced").
 */
export async function usageStatement(db: DbService, tenantId: string, programmeId: string, period: string): Promise<UsageStatement> {
  const { start, end } = periodRange(period);
  const r = await db.withTenantTx(systemContext(tenantId), async (tx) => {
    const calls = await row<Record<string, string>>(tx, sql`
      select count(*) filter (where direction = 'INBOUND' and answered_at is not null)::text as inbound, count(*) filter (where direction = 'OUTBOUND' and answered_at is not null)::text as outbound,
        coalesce(sum(talk_seconds), 0)::text as talk, coalesce(sum(duration_seconds), 0)::text as handle
      from call_record where programme_id = ${programmeId} and deleted_at is null and coalesce(started_at, created_at) >= ${start}::timestamptz and coalesce(started_at, created_at) < ${end}::timestamptz`);
    const convs = await rows<{ channel: string; n: string }>(tx, sql`
      select channel, count(*)::text as n from conversation where programme_id = ${programmeId} and deleted_at is null and created_at >= ${start}::timestamptz and created_at < ${end}::timestamptz group by channel order by channel`);
    const msgs = await rows<{ channel: string; prefix: string; n: string }>(tx, sql`
      select lower(c.channel) as channel, left(ltrim(coalesce(c.contact_address, ''), '+'), 4) as prefix, count(*)::text as n
      from chat_message m join conversation c on c.id = m.conversation_id
      where c.programme_id = ${programmeId} and m.deleted_at is null and m.direction = 'OUT' and m.status in ('SENT', 'DELIVERED', 'READ') and c.channel in ('SMS', 'WHATSAPP')
        and m.created_at >= ${start}::timestamptz and m.created_at < ${end}::timestamptz group by 1, 2`);
    const rates = await rows<{ channel: string; calling_code: string; amount_minor: string; currency: string }>(tx, sql`select channel, calling_code, amount_minor::text, currency from broadcast_rate`);
    const cfg = await row<{ currency: string; credit_price_minor: string }>(tx, sql`select currency, credit_price_minor::text from usage_config`);
    // AI usage is counted when the gateway tagged the event with the programme.
    const ai = await row<{ tokens: string; credits: string }>(tx, sql`
      select coalesce(sum(quantity), 0)::text as tokens, coalesce(sum(credits), 0)::text as credits from usage_event
      where kind = 'ai_tokens' and meta->>'programmeId' = ${programmeId} and created_at >= ${start}::timestamptz and created_at < ${end}::timestamptz`);
    return { calls, convs, msgs, rates, cfg, ai };
  });

  const lines: Line[] = [];
  const talk = num(r.calls?.talk) / 60, handle = num(r.calls?.handle) / 60;
  lines.push(unpriced('Handled calls (inbound)', num(r.calls?.inbound), 'calls'), unpriced('Handled calls (outbound)', num(r.calls?.outbound), 'calls'));
  for (const c of r.convs) lines.push(unpriced(`Conversations (${c.channel.charAt(0) + c.channel.slice(1).toLowerCase()})`, num(c.n), 'conversations'));
  lines.push(unpriced('Talk time', Math.round(talk * 10) / 10, 'minutes'), unpriced('Handle time', Math.round(handle * 10) / 10, 'minutes'));

  for (const channel of ['sms', 'whatsapp']) {
    const groups = r.msgs.filter((m) => m.channel === channel);
    const count = groups.reduce((a, g) => a + num(g.n), 0);
    const label = channel === 'sms' ? 'SMS messages sent' : 'WhatsApp messages sent';
    const chRates = r.rates.filter((x) => x.channel === channel);
    let amount = 0n;
    let priced = count > 0 || chRates.length > 0;
    const currencies = new Set(chRates.map((x) => x.currency));
    for (const g of groups) {
      const code = callingCodeOf(g.prefix);
      const rate = chRates.find((x) => x.calling_code === code) ?? chRates.find((x) => x.calling_code === 'default');
      if (!rate) { priced = false; break; }
      amount += BigInt(rate.amount_minor) * BigInt(g.n);
    }
    // No messages is a priced zero only when the tenant has set a rate; mixed currencies are not summed.
    lines.push(priced && currencies.size === 1 ? { label, quantity: count, unit: 'messages', amountMinor: amount.toString(), currencyCode: [...currencies][0]! } : unpriced(label, count, 'messages'));
  }

  const credits = num(r.ai?.credits);
  const creditPrice = r.cfg ? BigInt(Math.round(Number(r.cfg.credit_price_minor))) : null;
  lines.push(r.cfg && creditPrice !== null
    ? { label: 'AI usage', quantity: num(r.ai?.tokens), unit: 'tokens', amountMinor: String(BigInt(Math.round(credits * Number(creditPrice)))), currencyCode: r.cfg.currency }
    : unpriced('AI usage', num(r.ai?.tokens), 'tokens'));

  const pricedLines = lines.filter((l) => l.amountMinor !== null);
  const cur = new Set(pricedLines.map((l) => l.currencyCode));
  const total = pricedLines.length && cur.size === 1 ? pricedLines.reduce((a, l) => a + BigInt(l.amountMinor!), 0n).toString() : null;
  return { programmeId, period, lines, totalMinor: total, currencyCode: total === null ? null : [...cur][0]! };
}
