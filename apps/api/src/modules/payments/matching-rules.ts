import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, type Tx } from '../../core/db/db.service';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';

/** Each rule can be switched off on its own (Settings > Integrations > Payments). Everything is on until an admin says otherwise. */
export type MatchingRules = { matchByLink: boolean; matchByReference: boolean; suggestMatches: boolean; sendReceipts: boolean };
export const DEFAULT_MATCHING_RULES: MatchingRules = { matchByLink: true, matchByReference: true, suggestMatches: true, sendReceipts: true };

/** Read inside the caller's transaction; the tenant comes from RLS. */
export async function matchingRulesIn(tx: Tx): Promise<MatchingRules> {
  const r = await row<{ match_by_link: boolean; match_by_reference: boolean; suggest_matches: boolean; send_receipts: boolean }>(
    tx, sql`select match_by_link, match_by_reference, suggest_matches, send_receipts from payment_matching_rules`);
  return r ? { matchByLink: r.match_by_link, matchByReference: r.match_by_reference, suggestMatches: r.suggest_matches, sendReceipts: r.send_receipts } : { ...DEFAULT_MATCHING_RULES };
}

export const MatchingRulesInput = z.object({ matchByLink: z.boolean(), matchByReference: z.boolean(), suggestMatches: z.boolean(), sendReceipts: z.boolean() });

@Injectable()
export class MatchingRulesService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  get(ctx: RequestContext): Promise<MatchingRules> {
    return this.db.withTenantTx(ctx, (tx) => matchingRulesIn(tx));
  }

  async put(ctx: RequestContext, body: unknown): Promise<MatchingRules> {
    const b = parse(MatchingRulesInput, body);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into payment_matching_rules (tenant_id, match_by_link, match_by_reference, suggest_matches, send_receipts, updated_by, updated_at)
      values (${ctx.tenantId}, ${b.matchByLink}, ${b.matchByReference}, ${b.suggestMatches}, ${b.sendReceipts}, ${ctx.memberId ?? null}, now())
      on conflict (tenant_id) do update set match_by_link = excluded.match_by_link, match_by_reference = excluded.match_by_reference, suggest_matches = excluded.suggest_matches,
        send_receipts = excluded.send_receipts, updated_by = excluded.updated_by, updated_at = now()`));
    await this.audit.log(ctx, 'admin.payment_matching_rules_changed', { object: 'payment_matching_rules', payload: b });
    return this.get(ctx);
  }
}
