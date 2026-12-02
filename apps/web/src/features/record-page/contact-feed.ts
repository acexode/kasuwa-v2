import { userDateTimeFormat } from '@/lib/locale-defaults';
import type { TimelineEntry } from '@/features/activities/api';
import type { ConversationThread, ReceivedPayment } from './contact360-api';

/** The chips of the contact timeline, in the designed order. */
export type FeedFilter = 'all' | 'calls' | 'whatsapp' | 'sms' | 'email' | 'payments' | 'notes';
export const FEED_FILTERS: FeedFilter[] = ['all', 'calls', 'whatsapp', 'sms', 'email', 'payments', 'notes'];
export type FeedCategory = Exclude<FeedFilter, 'all'> | 'other';

export type FeedItem =
  | { type: 'entry'; id: string; at: string; category: FeedCategory; entry: TimelineEntry }
  | { type: 'thread'; id: string; at: string; category: FeedCategory; thread: ConversationThread }
  | { type: 'payment'; id: string; at: string; category: 'payments'; payment: ReceivedPayment };

/** Pure: which chip a timeline entry belongs to. Anything the chips do not name is "other" and shows under All only. */
export function entryCategory(name: string): FeedCategory {
  const n = name.toLowerCase();
  if (n.startsWith('call') || n.startsWith('linked-call')) return 'calls';
  if (n.startsWith('email') || n.startsWith('linked-email')) return 'email';
  if (n.startsWith('note') || n.startsWith('linked-note')) return 'notes';
  if (n.startsWith('payment') || n.startsWith('linked-payment')) return 'payments';
  return 'other';
}

/** Chat messages and received payments come from their own endpoints, so the plain timeline rows that say the same are left out once those loaded. */
const isChatEntry = (name: string) => /^(message|chat|conversation|whatsapp|sms|linked-message|linked-chat)/i.test(name);

/** Pure: the single newest-first list the timeline shows. */
export function buildFeed(input: { entries: TimelineEntry[]; threads?: ConversationThread[]; payments?: ReceivedPayment[] }): FeedItem[] {
  const out: FeedItem[] = [];
  for (const e of input.entries) {
    const category = entryCategory(e.name);
    if (input.threads && isChatEntry(e.name)) continue;
    if (input.payments && category === 'payments') continue;
    out.push({ type: 'entry', id: `e:${e.id}`, at: e.happenedAt, category, entry: e });
  }
  for (const t of input.threads ?? []) {
    out.push({ type: 'thread', id: `t:${t.conversationId}:${t.startedAt}`, at: t.endedAt, category: t.channel === 'WHATSAPP' ? 'whatsapp' : t.channel === 'SMS' ? 'sms' : 'other', thread: t });
  }
  for (const p of input.payments ?? []) out.push({ type: 'payment', id: `p:${p.id}`, at: p.paidAt, category: 'payments', payment: p });
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Pure: how many items each chip would show. */
export function feedCounts(items: FeedItem[]): Record<FeedFilter, number> {
  const c: Record<FeedFilter, number> = { all: items.length, calls: 0, whatsapp: 0, sms: 0, email: 0, payments: 0, notes: 0 };
  for (const i of items) if (i.category !== 'other') c[i.category] += 1;
  return c;
}

export const inFilter = (i: FeedItem, f: FeedFilter): boolean => f === 'all' || i.category === f;

/** Calendar day of an instant in a time zone, as a sortable key. */
export function dayKeyIn(iso: string, timeZone: string): string {
  try {
    return userDateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** Pure: items (newest first) split into runs that share a calendar day in the workspace time zone. */
export function groupByDayIn<T extends { at: string }>(items: T[], timeZone: string): Array<{ key: string; at: string; items: T[] }> {
  const out: Array<{ key: string; at: string; items: T[] }> = [];
  for (const i of items) {
    const key = dayKeyIn(i.at, timeZone);
    const last = out[out.length - 1];
    if (last?.key === key) last.items.push(i);
    else out.push({ key, at: i.at, items: [i] });
  }
  return out;
}

/** Short zone name for the "All times WAT" label: WAT for Africa/Lagos, the runtime's own short name elsewhere. */
export function zoneLabel(timeZone: string): string {
  try {
    return userDateTimeFormat('en-NG', { timeZone, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

/** Pure: "How much of the 24-hour WhatsApp window is left" for the composer pill, as "23h 18m". */
export function windowClock(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** Pure: the SLA chip of a ticket, from the due time. `null` when the ticket is closed or has no deadline. */
export function slaLeft(dueAt: string | null | undefined, now = Date.now()): { overdue: boolean; label: string; minutes: number } | null {
  if (!dueAt || Number.isNaN(Date.parse(dueAt))) return null;
  const minutes = Math.round((Date.parse(dueAt) - now) / 60_000);
  const abs = Math.abs(minutes);
  const label = abs >= 2880 ? `${Math.round(abs / 1440)}d` : abs >= 60 ? `${Math.floor(abs / 60)}h` : `${Math.max(abs, 1)}m`;
  return { overdue: minutes < 0, label, minutes };
}
