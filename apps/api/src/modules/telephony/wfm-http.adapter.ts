import type { RequestContext } from '../../core/request-context/request-context';
import type { AdherenceHistoryRow, AdherenceRow, WfmPort } from './ports';

type Fetch = typeof fetch;

/** Used when no WFM system is configured: every answer says so instead of failing. */
export const unconfiguredWfm: WfmPort = {
  scheduleAdherence: async () => ({ configured: false, rows: [] }),
  adherenceHistory: async () => ({ configured: false, rows: [] }),
};

/**
 * Talks to the separate WFM system over HTTP (WFM_BASE_URL, WFM_API_KEY). It only reads: current state and period history.
 * A failing WFM never breaks the caller; the answer is `configured: true` with no rows so scores fall back to the other parts.
 */
export class HttpWfmAdapter implements WfmPort {
  constructor(private readonly baseUrl: string, private readonly apiKey: string | undefined, private readonly doFetch: Fetch = fetch) {}

  private async get<T>(ctx: RequestContext, path: string, params: Record<string, string>): Promise<T | null> {
    const url = new URL(`${this.baseUrl.replace(/\/+$/, '')}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    try {
      const res = await this.doFetch(url, {
        headers: { accept: 'application/json', 'x-kasuwa-tenant': ctx.tenantId, ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
        signal: AbortSignal.timeout(8000),
      });
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  }

  async scheduleAdherence(ctx: RequestContext, memberIds: string[], at: Date) {
    const body = await this.get<{ rows?: AdherenceRow[] }>(ctx, '/adherence/current', { members: memberIds.join(','), at: at.toISOString() });
    return { configured: true, rows: body?.rows ?? [] };
  }

  async adherenceHistory(ctx: RequestContext, memberIds: string[], from: Date, to: Date) {
    const body = await this.get<{ rows?: { memberId: string; adherencePct: number | null }[] }>(ctx, '/adherence/history', {
      members: memberIds.join(','), from: from.toISOString(), to: to.toISOString(),
    });
    const rowsOut: AdherenceHistoryRow[] = (body?.rows ?? [])
      .filter((r) => typeof r.memberId === 'string')
      .map((r) => ({ memberId: r.memberId, adherencePct: typeof r.adherencePct === 'number' ? Math.max(0, Math.min(100, Math.round(r.adherencePct))) : null }));
    return { configured: true, rows: rowsOut };
  }
}

export function wfmFromEnv(env: NodeJS.ProcessEnv = process.env): WfmPort {
  return env.WFM_BASE_URL ? new HttpWfmAdapter(env.WFM_BASE_URL, env.WFM_API_KEY) : unconfiguredWfm;
}
