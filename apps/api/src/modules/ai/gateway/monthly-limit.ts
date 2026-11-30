import { ProblemException } from '../../../core/http/problem';

export type LimitState = 'none' | 'ok' | 'warning' | 'reached';

/** Share of the limit at which the settings page starts warning admins. */
export const WARN_AT = 0.8;

/** Pure: where this month's credit use stands against the workspace limit (null = no limit). */
export function limitStatus(used: number, limit: number | null): { limit: number | null; percentUsed: number | null; state: LimitState } {
  if (limit === null || limit <= 0) return { limit: null, percentUsed: null, state: 'none' };
  const ratio = used / limit;
  return { limit, percentUsed: Math.round(ratio * 1000) / 10, state: ratio >= 1 ? 'reached' : ratio >= WARN_AT ? 'warning' : 'ok' };
}

/** 429 in the standard problem envelope. `code` lets chat streams recognise it like other AI limits. */
export class AiMonthlyLimitError extends ProblemException {
  readonly code = 'ai_monthly_limit';
  constructor(readonly used: number, readonly limit: number) {
    super(
      429,
      'Too Many Requests',
      `This workspace has used its monthly AI limit (${Math.round(used).toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} credits). AI answers resume next month, or an admin can raise the limit in Settings, AI, Models.`,
      undefined,
      'ai_limit_reached',
    );
  }
}

type Entry = { limit: number | null; used: number; at: number };

/** Short per-tenant cache so the limit check adds no query to most calls. */
export class MonthlyUsageCache {
  private readonly m = new Map<string, Entry>();
  constructor(private readonly ttlMs = 30_000, private readonly now: () => number = Date.now) {}

  get(tenantId: string): Entry | undefined {
    const e = this.m.get(tenantId);
    return e && this.now() - e.at < this.ttlMs ? e : undefined;
  }
  set(tenantId: string, limit: number | null, used: number): void {
    this.m.set(tenantId, { limit, used, at: this.now() });
  }
  /** Adds spend that just happened so a burst of calls cannot run far past the limit between refreshes. */
  add(tenantId: string, credits: number): void {
    const e = this.m.get(tenantId);
    if (e) e.used += credits;
  }
  clear(tenantId: string): void {
    this.m.delete(tenantId);
  }
}
