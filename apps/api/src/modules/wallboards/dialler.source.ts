import { Logger } from '@nestjs/common';
import type { Tx } from '../../core/db/db.service';
import type { ConnectionsService } from '../telephony/connections.service';
import { computedMetrics, emptyStates, type BoardScope, type WallboardSnapshot, type WallboardSource } from './sources';

/**
 * Dialler driver: live agent states and the inbound queue come from the dialler (`GET /agents`, `GET /calls/waiting`).
 * The dialler's ClickHouse KPIs are hourly rollups with no ASA or SLA, so AHT, ASA, SLA and abandon stay computed from
 * Kasuwa call records. If the dialler is unreachable the board falls back to computed values and says so in `coverage`.
 */
export class DiallerSource implements WallboardSource {
  readonly id = 'dialler';
  private readonly log = new Logger('DiallerSource');
  constructor(private readonly connections: ConnectionsService, private readonly fallback: WallboardSource) {}

  async snapshot(tx: Tx, scope: BoardScope): Promise<WallboardSnapshot> {
    const base = await this.fallback.snapshot(tx, scope);
    const c = await this.connections.resolve(scope.tenantId, scope.programmeId);
    if (!c || c.conn.provider !== 'dialler' || !c.provider.listAgents || !c.provider.listWaiting) return { ...base, source: this.id, coverage: { ...base.coverage, live: 'unavailable' } };
    try {
      const [agents, waiting] = await Promise.all([c.provider.listAgents(c.conn), c.provider.listWaiting(c.conn)]);
      const scoped = agents.filter((a) => !scope.campaign || !a.campaign || a.campaign === scope.campaign);
      const byState = emptyStates();
      for (const a of scoped) byState[a.state]++;
      const m = await computedMetrics(tx, scope);
      return {
        ...base,
        ...m,
        source: this.id,
        callsWaiting: waiting.length,
        longestWaitSeconds: waiting.reduce((a, w) => Math.max(a, w.waitingSeconds), 0),
        agents: {
          total: scoped.length,
          byState,
          list: scoped.map((a) => ({
            externalAgentId: a.externalAgentId,
            memberId: base.agents.list.find((x) => x.externalAgentId === a.externalAgentId)?.memberId ?? null,
            name: a.name,
            state: a.state,
            campaign: a.campaign ?? null,
            since: a.since ?? null,
          })),
        },
        coverage: { waiting: 'live', agents: 'live', asa: 'computed', aht: 'computed', sla: 'computed', abandon: 'computed' },
      };
    } catch (e) {
      this.log.warn(`dialler wallboard feed failed, using computed data: ${(e as Error).message}`);
      return { ...base, source: this.id, coverage: { ...base.coverage, live: 'unavailable' } };
    }
  }
}
