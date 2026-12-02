import type { DailyTrend } from '../portal/ports';

export const TREND_DAYS = 14;

const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

/** One point per day ending today (UTC), oldest first. Days with no data are null, not zero, so a quiet day does not look like a failure. */
export function buildTrends(
  days: number,
  now: Date,
  tickets: { day: string; total: number; breached: number }[],
  qa: { day: string; avg: number }[],
): DailyTrend[] {
  const axis = Array.from({ length: days }, (_, i) => dayKey(new Date(now.getTime() - (days - 1 - i) * 86_400_000)));
  const byTicket = new Map(tickets.map((t) => [t.day, t]));
  const byQa = new Map(qa.map((q) => [q.day, q.avg]));
  return [
    { key: 'tickets', label: 'Tickets per day', unit: 'count', points: axis.map((date) => ({ date, value: byTicket.get(date)?.total ?? 0 })) },
    {
      key: 'sla', label: 'Within SLA', unit: 'percent',
      points: axis.map((date) => { const t = byTicket.get(date); return { date, value: t && t.total > 0 ? Math.round(((t.total - t.breached) / t.total) * 1000) / 10 : null }; }),
    },
    { key: 'qa', label: 'Average QA score', unit: 'percent', points: axis.map((date) => ({ date, value: byQa.has(date) ? Math.round(byQa.get(date)! * 10) / 10 : null })) },
  ];
}
