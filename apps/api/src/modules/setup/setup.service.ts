import { Injectable } from '@nestjs/common';
import { isBusinessKind, type BusinessKind } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

/** The order a new contact-centre workspace is best set up in; each step builds on the one before it. */
export const BPO_STEPS = ['workspace', 'clients', 'people', 'channels', 'queues', 'skills', 'teams', 'wrapUp', 'scripts', 'leads'] as const;
export type SetupStepId = (typeof BPO_STEPS)[number];
export type SetupStep = { id: SetupStepId; done: boolean; count: number };
export type SetupProgress = { kind: BusinessKind | null; steps: SetupStep[] };

type Counts = Record<Exclude<SetupStepId, 'workspace'>, number>;

@Injectable()
export class SetupService {
  constructor(private readonly dbs: DbService) {}

  /** How far the workspace is through its setup. Only contact-centre workspaces have steps today; others get an empty list. */
  async progress(ctx: RequestContext): Promise<SetupProgress> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const t = await row<{ settings: { businessKind?: unknown } }>(tx, sql`select settings from tenant where id = ${ctx.tenantId}`);
      const stored = t?.settings?.businessKind;
      const kind = isBusinessKind(stored) ? stored : null;
      if (kind !== 'bpo') return { kind, steps: [] };
      // One round trip: every count is a small indexed scan on tenant-scoped tables (RLS applies).
      const c = await row<Record<keyof Counts, string>>(tx, sql`select
        (select count(*) from programme where not is_default) as clients,
        (select count(*) from tenant_member) as people,
        (select count(*) from channel_account where deleted_at is null) as channels,
        (select count(*) from routing_queue where not is_default) as queues,
        (select count(*) from agent_routing_profile where jsonb_typeof(skills) = 'array' and jsonb_array_length(skills) > 0) as skills,
        (select count(*) from team) as teams,
        (select count(*) from disposition) as "wrapUp",
        (select count(*) from call_script) as scripts,
        (select count(*) from lead where deleted_at is null) as leads`);
      const n = (k: keyof Counts) => Number(c?.[k] ?? 0);
      const done = (k: keyof Counts) => (k === 'people' ? n(k) > 1 : n(k) > 0); // the owner is always the first person
      return {
        kind,
        steps: BPO_STEPS.map((id) => (id === 'workspace' ? { id, done: true, count: 1 } : { id, done: done(id), count: n(id) })),
      };
    });
  }
}
