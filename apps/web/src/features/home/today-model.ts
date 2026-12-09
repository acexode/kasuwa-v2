import { userNumberFormat } from '@/lib/locale-defaults';
import type { Conversation } from '@/features/inbox/api';
import type { Task } from '@/features/activities/api';
import type { Money, RecordRow } from '@/lib/contracts';

/** Pure rules behind Today: what needs you, which fact leads the headline, which layout a person sees. */

export type Tr = (key: string, values?: Record<string, string | number>) => string;
export type Tone = 'breach' | 'risk' | 'info';
export type NeedAction = { labelKey: string; href: string };
export type NeedItem = {
  id: string;
  tone: Tone;
  kind: string;
  title: string;
  subject?: string;
  reason: string;
  /** Sort key within a tone: earlier deadlines first. */
  at: number;
  action?: NeedAction;
  /** The only source that can be completed on the server; everything else is dismissed on this device. */
  taskId?: string;
  /** Offers "when they reply" in the snooze menu. */
  waiting?: boolean;
};

const TONE_RANK: Record<Tone, number> = { breach: 0, risk: 1, info: 2 };
const HOUR = 3_600_000;

export const sortNeeds = (items: NeedItem[]): NeedItem[] => [...items].sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || a.at - b.at);

export const endOfDay = (now: Date): number => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();

export function tasksToNeeds(tasks: Task[], now: Date, tr: Tr, time: (d: Date) => string): NeedItem[] {
  const end = endOfDay(now);
  return tasks
    .filter((t) => t.status !== 'DONE' && t.dueAt && new Date(t.dueAt).getTime() < end)
    .map((t) => {
      const due = new Date(t.dueAt!);
      const overdue = due.getTime() < now.getTime();
      return {
        id: `task:${t.id}`, taskId: t.id, kind: 'task', tone: overdue ? 'risk' : 'info',
        title: t.title, reason: overdue ? tr('needs.overdue', { time: time(due) }) : tr('needs.dueAt', { time: time(due) }), at: due.getTime(),
      } satisfies NeedItem;
    });
}

export function conversationsToNeeds(list: Conversation[], now: Date, tenant: string, tr: Tr): NeedItem[] {
  const out: NeedItem[] = [];
  for (const c of list) {
    if (c.status !== 'OPEN') continue;
    const who = c.personName ?? c.contactAddress ?? c.subject;
    const due = c.nextResponseDueAt ?? c.firstResponseDueAt;
    const dueMs = due ? new Date(due).getTime() : null;
    const soon = dueMs !== null && dueMs - now.getTime() < 2 * HOUR;
    if (!c.slaBreached && !soon && c.unreadCount === 0) continue;
    out.push({
      id: `conversation:${c.id}`, kind: 'conversation', waiting: true,
      tone: c.slaBreached ? 'breach' : soon ? 'risk' : 'info',
      title: c.slaBreached ? tr('needs.slaBreached', { who }) : soon ? tr('needs.slaSoon', { who }) : tr('needs.messaged', { who }),
      subject: who, reason: c.lastMessagePreview ?? c.subject, at: dueMs ?? new Date(c.lastMessageAt ?? now).getTime(),
      action: { labelKey: 'needs.reply', href: `/${tenant}/inbox` },
    });
  }
  return out;
}

export type DealRow = RecordRow & { name?: string; amount?: Money | null; closeDate?: string | null; stage?: string; isRotting?: boolean; rottingSince?: string | null };
const OPEN_STAGE = (d: DealRow) => d.stage !== 'WON' && d.stage !== 'LOST';

export function dealsToNeeds(deals: DealRow[], now: Date, tenant: string, tr: Tr): NeedItem[] {
  const out: NeedItem[] = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const d of deals.filter(OPEN_STAGE)) {
    const name = d.name ?? '';
    const past = d.closeDate ? new Date(d.closeDate).getTime() < today : false;
    const base = { id: `deal:${d.id}`, kind: 'deal', subject: name, action: { labelKey: 'needs.openDeal', href: `/${tenant}/objects/opportunity/${d.id}` } };
    if (past) out.push({ ...base, tone: 'breach', title: tr('needs.closeDatePassed', { name }), reason: tr('needs.closeDatePassedHint'), at: new Date(d.closeDate!).getTime() });
    else if (d.isRotting) out.push({ ...base, tone: 'risk', title: tr('needs.quiet', { name }), reason: tr('needs.quietHint'), at: d.rottingSince ? new Date(d.rottingSince).getTime() : now.getTime() });
  }
  return out;
}

/* ---- snooze ---- */
export type Snoozes = Record<string, string>;
export const activeSnoozes = (s: Snoozes, now: Date): Snoozes => Object.fromEntries(Object.entries(s).filter(([, until]) => new Date(until).getTime() > now.getTime()));
export const applySnoozes = (items: NeedItem[], s: Snoozes, dismissed: ReadonlySet<string>, now: Date): NeedItem[] =>
  items.filter((i) => !dismissed.has(i.id) && !(s[i.id] && new Date(s[i.id]!).getTime() > now.getTime()));

export type SnoozeChoice = { id: 'later' | 'tomorrow' | 'monday' | 'reply'; until: Date };
/** Options worded for the situation; "when they reply" only exists for items waiting on a customer. */
export function snoozeChoices(now: Date, waiting: boolean): SnoozeChoice[] {
  const later = new Date(now.getTime() + 3 * HOUR);
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 9, 0, 0);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  const choices: SnoozeChoice[] = [];
  if (later.getDate() === now.getDate() && later.getHours() < 18) choices.push({ id: 'later', until: later });
  choices.push({ id: 'tomorrow', until: day(1) });
  if (toMonday > 1) choices.push({ id: 'monday', until: day(toMonday) });
  // Without a reply signal the item comes back after three days; the inbox clears it sooner when they answer.
  if (waiting) choices.push({ id: 'reply', until: day(3) });
  return choices;
}

/* ---- headline ---- */
export type Fact = { rank: 1 | 2 | 3 | 4 | 5 | 6; kind: string; key: string; values: Record<string, string | number>; href?: string };

/**
 * The highest-ranked fact leads; a second one is added only if it is a different kind. If nothing needs the
 * person, the fallback says so.
 */
export function pickHeadline(facts: Fact[]): Fact[] {
  const sorted = [...facts].sort((a, b) => a.rank - b.rank);
  const first = sorted[0];
  if (!first) return [{ rank: 6, kind: 'clear', key: 'clear', values: {} }];
  const second = sorted.find((f) => f !== first && f.kind !== first.kind);
  return second ? [first, second] : [first];
}

/** Compact money for the headline (₦71.4m); the caller keeps the full value for hover. */
export function compactMoney(minor: string, currencyCode: string, locale: string): string {
  const major = Number(minor) / 100;
  const sym = userNumberFormat(locale, { style: 'currency', currency: currencyCode, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(0).replace(/[\d\s.,]/g, '');
  const abs = Math.abs(major);
  const [div, suffix] = abs >= 1e9 ? [1e9, 'bn'] : abs >= 1e6 ? [1e6, 'm'] : abs >= 1e3 ? [1e3, 'k'] : [1, ''];
  const n = major / (div as number);
  return `${sym}${suffix ? String(Math.round(n * 10) / 10) : Math.round(n).toLocaleString(locale)}${suffix}`;
}

export function sumMoney(rows: { amount?: Money | null }[], currency?: string): Money | null {
  const cur = currency ?? rows.find((r) => r.amount)?.amount?.currencyCode;
  if (!cur) return null;
  let total = 0n;
  for (const r of rows) if (r.amount && r.amount.currencyCode === cur) total += BigInt(r.amount.amountMinor);
  return { amountMinor: total.toString(), currencyCode: cur };
}

/* ---- layout ---- */
export type TodayLayout = 'sales' | 'manager' | 'shift' | 'floor' | 'shop' | 'firstRun';
export const TODAY_LAYOUTS: TodayLayout[] = ['sales', 'manager', 'shift', 'floor', 'shop', 'firstRun'];

/** Managers and supervisors lead a team: they get the forecast, approvals and leaderboard Home. The rail uses the same words. */
export const isManagerRole = (role: string | null | undefined): boolean => /manager|supervisor|team ?lead/i.test(role ?? '');

export type LayoutSignals = {
  override?: string | null;
  /** Barge/whisper or QA management: someone who runs a floor. False while permissions load. */
  floorPowers: boolean;
  /** The member's role leads a team (see `isManagerRole`). */
  manager?: boolean;
  tasks: number; conversations: number; deals: number; pendingPayments: number; records: number;
};

/** There is no role field on a person, so the layout follows what they have: floor powers, a queue, deals, or payment links. */
export function resolveLayout(s: LayoutSignals): TodayLayout {
  if (s.override && (TODAY_LAYOUTS as string[]).includes(s.override)) return s.override as TodayLayout;
  if (s.tasks + s.conversations + s.deals + s.pendingPayments + s.records === 0) return 'firstRun';
  if (s.manager) return 'manager';
  // Admins hold every permission, so floor powers alone mean "runs a floor" only for someone who is not selling.
  if (s.floorPowers && s.deals === 0) return 'floor';
  if (s.deals === 0 && s.conversations > 0) return 'shift';
  if (s.deals === 0 && s.pendingPayments > 0) return 'shop';
  return 'sales';
}

/** "This week" runs to the end of the coming Sunday. */
export const endOfWeek = (now: Date): number => {
  const toSunday = (7 - now.getDay()) % 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + toSunday + 1).getTime();
};

/**
 * Sum in `currency` using `rates` (multiplier to that currency per source currency). Null when any amount is in a
 * currency without a rate: a partial sum would be a wrong number.
 */
export function sumMoneyIn(rows: { amount?: Money | null }[], currency: string, rates: Record<string, number>): Money | null {
  let total = 0;
  for (const r of rows) {
    if (!r.amount) continue;
    const from = r.amount.currencyCode;
    const rate = from === currency ? 1 : rates[from];
    if (rate === undefined) return null;
    total += Number(r.amount.amountMinor) * rate;
  }
  return { amountMinor: String(Math.round(total)), currencyCode: currency };
}
