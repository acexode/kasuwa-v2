import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { localMinutes, addMinutes } from './util';
import type { ConsentDecision, ConsentPort, MarketingChannel } from './ports';

export const CAP_WINDOW_DAYS = 7;
const DAY = 86_400_000;
export const BUDGET_CHANNELS = ['whatsapp', 'sms', 'email', 'events_ads'] as const;
export type BudgetChannel = (typeof BUDGET_CHANNELS)[number];
export type SendSource = 'broadcast' | 'journey' | 'sequence' | 'event_reminder' | 'ab_test';

export type MarketingSettings = { frequencyCapEnabled: boolean; frequencyCapMax: number; budgets: Partial<Record<BudgetChannel, string>>; blockedWeekdays: number[]; blockedDates: string[] };
export const DEFAULT_SETTINGS: MarketingSettings = { frequencyCapEnabled: true, frequencyCapMax: 3, budgets: {}, blockedWeekdays: [], blockedDates: [] };

const localDate = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const localWeekday = (at: Date, timeZone: string): number => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(at));

/** True when the local calendar day of `at` is one marketing must not send on. */
export function isBlockedDay(at: Date, timeZone: string, weekdays: number[], dates: string[]): boolean {
  return weekdays.includes(localWeekday(at, timeZone)) || dates.includes(localDate(at, timeZone));
}

/** When `at` is on a blocked day, the first moment of the next day that is not blocked; null when sending is allowed now (or every weekday is blocked). */
export function blockedDayRetry(at: Date, timeZone: string, weekdays: number[], dates: string[]): Date | null {
  if (!isBlockedDay(at, timeZone, weekdays, dates)) return null;
  if (new Set(weekdays).size >= 7) return null;
  let t = at;
  for (let i = 0; i < 400; i++) {
    t = addMinutes(t, 1440 - localMinutes(t, timeZone));
    if (!isBlockedDay(t, timeZone, weekdays, dates)) return t;
  }
  return null;
}

/** When a person at the cap can next be messaged: the moment enough old sends leave the rolling window. `sends` are send timestamps; null means not at the cap. */
export function capRetryAt(sends: Date[], max: number, now: Date): Date | null {
  const live = sends.filter((s) => +now - +s < CAP_WINDOW_DAYS * DAY).sort((a, b) => +a - +b);
  if (live.length < max) return null;
  return new Date(+live[live.length - max]! + CAP_WINDOW_DAYS * DAY + 1000);
}

export type BudgetLine = { budgetMinor: number; spentMinor: number; thisSendMinor: number; leftMinor: number; usedPercent: number; over: boolean };

/** Month-to-date spend plus this send against the monthly budget. `over` means this send takes the month past it (a warning, never a block). */
export function budgetLine(budgetMinor: number, spentMinor: number, thisSendMinor: number): BudgetLine {
  const after = spentMinor + thisSendMinor;
  return { budgetMinor, spentMinor, thisSendMinor, leftMinor: Math.max(0, budgetMinor - after), usedPercent: budgetMinor > 0 ? Math.round((after / budgetMinor) * 100) : 0, over: budgetMinor > 0 && after > budgetMinor };
}

export const monthStart = (now = new Date()): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * A person's best hour from their own read times (needs `min` reads); `fallback` (the segment's best hour) otherwise, null when there is neither.
 * Ties go to the earlier hour.
 */
export function bestHour(readHours: number[], min = 3, fallback: number | null = null): number | null {
  if (readHours.length < min) return fallback;
  const counts = new Map<number, number>();
  for (const h of readHours) counts.set(h, (counts.get(h) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
}

/** The first moment from `from` (within 24 h) whose local hour in `timeZone` is `hour`: `from` itself when it already is, else the top of that hour. */
export function nextAtHour(hour: number, from: Date, timeZone: string): Date {
  if (Math.floor(localMinutes(from, timeZone) / 60) === hour) return from;
  const top = new Date(Math.ceil(+from / 3_600_000) * 3_600_000);
  for (let i = 0; i < 25; i++) {
    const d = addMinutes(top, i * 60);
    if (Math.floor(localMinutes(d, timeZone) / 60) === hour) return d;
  }
  return from;
}

/**
 * The one gate every marketing send goes through: consent (which owns DND and quiet hours), then the frequency cap.
 * Transactional messages (invoices, reminders, tickets, notifications) never come here, so neither the cap nor the budget can block them.
 */
export class SendGateService {
  async settings(tx: Tx, tenantId: string): Promise<MarketingSettings> {
    const r = await row<{ frequency_cap_enabled: boolean; frequency_cap_max: number; budgets: Record<string, string> | null; blocked_weekdays: number[] | null; blocked_dates: string[] | null }>(tx, sql`select frequency_cap_enabled, frequency_cap_max, budgets, blocked_weekdays, blocked_dates from marketing_settings where tenant_id = ${tenantId}`);
    return r ? { frequencyCapEnabled: r.frequency_cap_enabled, frequencyCapMax: r.frequency_cap_max, budgets: r.budgets ?? {}, blockedWeekdays: r.blocked_weekdays ?? [], blockedDates: r.blocked_dates ?? [] } : { ...DEFAULT_SETTINGS };
  }

  /** Marketing sends per person inside the rolling window, for the given people. */
  async windowSends(tx: Tx, tenantId: string, personIds: string[], now = new Date()): Promise<Map<string, Date[]>> {
    const out = new Map<string, Date[]>();
    const since = new Date(+now - CAP_WINDOW_DAYS * DAY).toISOString();
    for (let i = 0; i < personIds.length; i += 1000) {
      const ids = JSON.stringify(personIds.slice(i, i + 1000));
      const r = await rows<{ person_id: string; sent_at: string }>(tx, sql`select person_id, sent_at from marketing_send_log where tenant_id = ${tenantId} and sent_at > ${since}
        and person_id in (select x::uuid from jsonb_array_elements_text(${ids}::jsonb) x)`);
      for (const x of r) out.set(x.person_id, [...(out.get(x.person_id) ?? []), new Date(x.sent_at)]);
    }
    return out;
  }

  /** The people (of `personIds`) who already have the maximum messages this week; empty when the cap is off. */
  async cappedPeople(tx: Tx, tenantId: string, personIds: string[], now = new Date()): Promise<{ capped: Set<string>; max: number }> {
    const s = await this.settings(tx, tenantId);
    const capped = new Set<string>();
    if (!s.frequencyCapEnabled) return { capped, max: s.frequencyCapMax };
    for (const [id, sends] of await this.windowSends(tx, tenantId, personIds, now)) if (capRetryAt(sends, s.frequencyCapMax, now)) capped.add(id);
    return { capped, max: s.frequencyCapMax };
  }

  /** Consent, DND and quiet hours first; then the cap. `reason: 'frequency_cap'` carries `retryAt`, the next free slot. */
  async check(tx: Tx, tenantId: string, consent: ConsentPort, q: { personId: string; channel: MarketingChannel; purpose: 'marketing' | 'sales' | 'service'; at?: Date }): Promise<ConsentDecision> {
    const d = await consent.canContact(tx, tenantId, { personId: q.personId, channel: q.channel, purpose: q.purpose, ...(q.at ? { at: q.at } : {}) });
    return this.capCheck(tx, tenantId, q.personId, d, q.purpose !== 'service');
  }

  /** Applies only the cap on top of an existing consent decision (sequences keep their own consent rules). */
  async capCheck(tx: Tx, tenantId: string, personId: string, decision: ConsentDecision, counts = true, now = new Date()): Promise<ConsentDecision> {
    if (!decision.allowed || !counts) return decision;
    const s = await this.settings(tx, tenantId);
    if (s.blockedWeekdays.length || s.blockedDates.length) {
      const tz = (await row<{ default_timezone: string }>(tx, sql`select default_timezone from compliance_settings where tenant_id = ${tenantId}`))?.default_timezone ?? 'Africa/Lagos';
      const retryAt = blockedDayRetry(now, tz, s.blockedWeekdays, s.blockedDates);
      if (retryAt) return { allowed: false, reason: 'blocked_day', retryAt };
    }
    if (!s.frequencyCapEnabled) return decision;
    const sends = (await this.windowSends(tx, tenantId, [personId], now)).get(personId) ?? [];
    const retryAt = capRetryAt(sends, s.frequencyCapMax, now);
    return retryAt ? { allowed: false, reason: 'frequency_cap', retryAt } : decision;
  }

  /** Writes the send into the log the cap and the budget read. Not for test sends. */
  async record(tx: Tx, tenantId: string, e: { personId: string; channel: MarketingChannel; source: SendSource; sourceId?: string | null }): Promise<void> {
    await tx.execute(sql`insert into marketing_send_log (tenant_id, person_id, channel, source, source_id) values (${tenantId}, ${e.personId}, ${e.channel}, ${e.source}, ${e.sourceId ?? null})`);
  }

  /** Month-to-date spend by budget channel: messages x the channel's unit price, plus recorded costs (events, ads...) under `events_ads`. */
  async spend(tx: Tx, tenantId: string, unit: Record<'whatsapp' | 'sms' | 'email', number>, currency: string, now = new Date()): Promise<Record<BudgetChannel, number>> {
    const from = monthStart(now).toISOString();
    const out: Record<BudgetChannel, number> = { whatsapp: 0, sms: 0, email: 0, events_ads: 0 };
    const sends = await rows<{ channel: 'whatsapp' | 'sms' | 'email'; n: number }>(tx, sql`select channel, count(*)::int n from marketing_send_log where tenant_id = ${tenantId} and sent_at >= ${from} group by channel`);
    for (const s of sends) out[s.channel] = Math.round(unit[s.channel] * s.n);
    const costs = await row<{ minor: string }>(tx, sql`select coalesce(sum(amount_minor), 0)::text as minor from marketing_cost where tenant_id = ${tenantId} and currency = ${currency} and incurred_on >= ${from}::date`);
    out.events_ads = Number(costs?.minor ?? 0);
    return out;
  }
}
