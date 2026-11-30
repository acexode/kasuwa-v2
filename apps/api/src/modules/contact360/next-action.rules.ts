/** The rules behind the "Next best action" card. Pure: they read facts the service gathered and never invent any. */

export type PromiseFact = { callId: string; at: string; quote: string };
export type ReplyOwedFact = { conversationId: string; channel: 'WHATSAPP' | 'SMS'; lastInboundAt: string; preview: string | null; windowMinutesLeft: number | null };
export type OverdueFact = { invoiceId: string; number: string; dueDate: string; amountMinor: string; currency: string };

export type NextActionFacts = { promise: PromiseFact | null; replyOwed: ReplyOwedFact | null; overdue: OverdueFact | null };

export type NextAction = {
  /** Names the situation (rule plus the record behind it): "Not now" is remembered against it. */
  key: string;
  rule: 'promise' | 'reply_owed' | 'invoice_overdue';
  /** The channel a message about it should go on, null when any will do. */
  channel: 'WHATSAPP' | 'SMS' | null;
  /** Facts for the card's wording. Everything shown comes from here. */
  params: Record<string, string | number | null>;
};

/** Words that turn an agent's sentence on a call into a promise: "I will send", "we'll revert", "I'll call you back". */
const PROMISE = /\b(i|we)(\s+will|'ll|\s+shall)\s+(send|share|revert|call|get back|email|forward|follow up|confirm|update|bring|prepare|draft)\b/i;

/** Pure: the latest agent sentence that promises something, from transcript lines. */
export function findPromise(lines: { speaker: string; text: string }[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (l.speaker === 'agent' && PROMISE.test(l.text)) return l.text.trim().slice(0, 240);
  }
  return null;
}

/** Pure: minutes left of the 24-hour WhatsApp window that a customer message opened. */
export function windowLeft(lastInboundAt: string, now: Date): number {
  return Math.max(0, Math.floor((Date.parse(lastInboundAt) + 24 * 3_600_000 - now.getTime()) / 60_000));
}

/** Pure: the rules in priority order, skipping situations the member has put off. A promise made, then a customer waiting, then money owed. */
export function pickNextAction(facts: NextActionFacts, dismissed: ReadonlySet<string> = new Set()): NextAction | null {
  const candidates: NextAction[] = [];
  const p = facts.promise;
  if (p) candidates.push({ key: `promise:${p.callId}`, rule: 'promise', channel: null, params: { quote: p.quote, at: p.at } });
  const r = facts.replyOwed;
  if (r && (r.channel === 'SMS' || (r.windowMinutesLeft ?? 0) > 0)) {
    candidates.push({ key: `reply_owed:${r.conversationId}:${r.lastInboundAt}`, rule: 'reply_owed', channel: r.channel, params: { channel: r.channel, at: r.lastInboundAt, preview: r.preview, minutesLeft: r.channel === 'WHATSAPP' ? r.windowMinutesLeft : null } });
  }
  const o = facts.overdue;
  if (o) candidates.push({ key: `invoice_overdue:${o.invoiceId}`, rule: 'invoice_overdue', channel: null, params: { number: o.number, dueDate: o.dueDate, amountMinor: o.amountMinor, currency: o.currency } });
  return candidates.find((c) => !dismissed.has(c.key)) ?? null;
}
