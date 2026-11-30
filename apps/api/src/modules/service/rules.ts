/** Pure service-desk rules: assignment choice, SLA milestone sizing, status rules, survey maths. No I/O. */
import type { TicketPriority, TicketStatus } from './standard-objects';

// ---- assignment ---------------------------------------------------------------------------------------------

export type AssignMode = 'manual' | 'round_robin' | 'load_based';
export type Candidate = { memberId: string; skills: string[]; lastAssignedAt: string | null; openCount: number; isActive?: boolean };

const norm = (s: string): string => s.trim().toLowerCase();

export function hasSkills(memberSkills: string[], required: string[]): boolean {
  const have = new Set(memberSkills.map(norm));
  return required.every((r) => have.has(norm(r)));
}

/**
 * Round robin picks whoever was assigned longest ago (never-assigned first). Load based picks the fewest open tickets, with
 * round-robin order as the tie-break. Members lacking any required skill or marked inactive are skipped. Returns null when
 * nobody qualifies or the mode is manual.
 */
export function chooseMember(candidates: Candidate[], mode: AssignMode, requiredSkills: string[] = []): string | null {
  if (mode === 'manual') return null;
  const eligible = candidates.filter((c) => c.isActive !== false && hasSkills(c.skills, requiredSkills));
  if (!eligible.length) return null;
  const last = (c: Candidate): number => (c.lastAssignedAt ? Date.parse(c.lastAssignedAt) : -Infinity);
  const sorted = [...eligible].sort((a, b) => {
    if (mode === 'load_based' && a.openCount !== b.openCount) return a.openCount - b.openCount;
    const d = last(a) - last(b);
    if (d !== 0 && !Number.isNaN(d)) return d;
    return a.memberId.localeCompare(b.memberId);
  });
  return sorted[0]!.memberId;
}

// ---- SLA ----------------------------------------------------------------------------------------------------

export type SlaKind = 'first_response' | 'next_response' | 'resolution';
export type Milestone = { kind: SlaKind; minutes: number; byPriority?: Partial<Record<TicketPriority, number>>; warnPct?: number };

export const DEFAULT_WARN_PCT = 80;

export function milestoneMinutes(m: Milestone, priority: TicketPriority): number {
  return m.byPriority?.[priority] ?? m.minutes;
}

/** Minutes after start at which the warning fires, clamped to (0, target]. */
export function warnMinutes(target: number, warnPct: number = DEFAULT_WARN_PCT): number {
  const pct = Math.min(Math.max(warnPct, 1), 100);
  return Math.max(1, Math.min(target, Math.floor((target * pct) / 100)));
}

export const PRIORITY_ORDER: TicketPriority[] = ['low', 'normal', 'high', 'urgent'];
export const raisePriority = (p: TicketPriority): TicketPriority => PRIORITY_ORDER[Math.min(PRIORITY_ORDER.indexOf(p) + 1, PRIORITY_ORDER.length - 1)]!;

// ---- status -------------------------------------------------------------------------------------------------

export const OPEN_STATUSES: TicketStatus[] = ['new', 'open', 'pending', 'on_hold'];
export const isActiveStatus = (s: string): boolean => OPEN_STATUSES.includes(s as TicketStatus);

/** Closed tickets are final; a solved ticket may be reopened but not sent back to "new". */
export function checkStatusChange(from: string, to: string): string | null {
  if (from === to) return null;
  if (from === 'closed') return 'A closed ticket cannot be changed. Create a follow-up ticket instead.';
  if (from === 'solved' && to === 'new') return 'A solved ticket cannot go back to New; reopen it instead.';
  return null;
}

// ---- surveys ------------------------------------------------------------------------------------------------

export function scoreRange(kind: 'csat' | 'nps'): [number, number] {
  return kind === 'nps' ? [0, 10] : [1, 5];
}

export function npsSummary(scores: number[]): { responses: number; promoters: number; passives: number; detractors: number; nps: number | null } {
  const promoters = scores.filter((s) => s >= 9).length;
  const detractors = scores.filter((s) => s <= 6).length;
  const passives = scores.length - promoters - detractors;
  return { responses: scores.length, promoters, passives, detractors, nps: scores.length ? Math.round(((promoters - detractors) / scores.length) * 100) : null };
}

/** CSAT percentage = share of 4 and 5 scores. */
export function csatSummary(scores: number[]): { responses: number; average: number | null; satisfiedPct: number | null } {
  if (!scores.length) return { responses: 0, average: null, satisfiedPct: null };
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { responses: scores.length, average: Math.round(avg * 100) / 100, satisfiedPct: Math.round((scores.filter((s) => s >= 4).length / scores.length) * 100) };
}

/** CSAT bands: satisfied 4-5, neutral 3, unsatisfied 1-2; median, and the change in the satisfied share against the previous period. */
export function csatBands(scores: number[], previous: number[] = []) {
  const share = (xs: number[]) => (xs.length ? Math.round((xs.filter((x) => x >= 4).length / xs.length) * 100) : null);
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = sorted.length ? (sorted.length % 2 ? sorted[Math.floor(mid)]! : (sorted[mid - 1]! + sorted[mid]!) / 2) : null;
  const now = share(scores), before = share(previous);
  return {
    total: scores.length, satisfied: scores.filter((x) => x >= 4).length, neutral: scores.filter((x) => x === 3).length, unsatisfied: scores.filter((x) => x <= 2).length,
    satisfiedPct: now, average: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100 : null, median,
    previousSatisfiedPct: before, deltaPoints: now !== null && before !== null ? now - before : null,
  };
}

// ---- email subject tokens -----------------------------------------------------------------------------------

export const ticketToken = (n: number): string => `[#${n}]`;
export function ticketNumberFromSubject(subject: string): number | null {
  const m = /\[#(\d{1,9})\]/.exec(subject);
  return m ? Number(m[1]) : null;
}
export const stripReplyPrefixes = (s: string): string => s.replace(/^(\s*(re|fwd?|aw|tr)\s*:\s*)+/i, '').replace(/\[#\d+\]\s*/g, '').trim();
