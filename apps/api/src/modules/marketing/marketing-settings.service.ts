import { Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService } from '../../core/db/db.service';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { BroadcastsService } from './broadcasts.service';
import { defaultSender } from './util';
import { BUDGET_CHANNELS, SendGateService, type BudgetChannel } from './send-gate';

const Amount = z.string().regex(/^\d{1,15}$/).nullable().optional();

export const MarketingSettingsInput = z.object({
  frequencyCapEnabled: z.boolean(),
  frequencyCapMax: z.number().int().min(1).max(50),
  /** Monthly budget per channel in minor units; null or missing means no budget for that channel. */
  budgets: z.object({ whatsapp: Amount, sms: Amount, email: Amount, events_ads: Amount }).default({}),
  /** The default From of email broadcasts. Both blank clears it; an address without a name is fine. */
  defaultFromName: z.string().trim().max(120).nullable().optional(),
  defaultFromEmail: z.string().trim().toLowerCase().email().max(254).or(z.literal('')).nullable().optional(),
  /** Whole days nothing marketing goes out: weekdays 0 (Sunday) to 6, and one-off dates (YYYY-MM-DD). Messages wait for the next open day. */
  blockedWeekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  blockedDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(200).default([]),
});

/** Settings → Marketing: the frequency cap and the optional monthly budgets, with this month's spend beside each budget. */
@Injectable()
export class MarketingSettingsService {
  private readonly gate = new SendGateService();

  constructor(private readonly db: DbService, private readonly broadcasts: BroadcastsService, @Optional() private readonly audit?: AuditService) {}

  async get(ctx: RequestContext) {
    const s = await this.db.withTenantTx(ctx, (tx) => this.gate.settings(tx, ctx.tenantId));
    const { currencyCode, spent } = await this.broadcasts.monthlySpend(ctx);
    const sender = await this.db.withTenantTx(ctx, (tx) => defaultSender(tx, ctx.tenantId));
    return { defaultFromName: sender.name, defaultFromEmail: sender.email, frequencyCapEnabled: s.frequencyCapEnabled, frequencyCapMax: s.frequencyCapMax, windowDays: 7, blockedWeekdays: s.blockedWeekdays, blockedDates: s.blockedDates, budgets: Object.fromEntries(BUDGET_CHANNELS.map((c) => [c, s.budgets[c] ?? null])) as Record<BudgetChannel, string | null>, spentMinor: Object.fromEntries(BUDGET_CHANNELS.map((c) => [c, String(spent[c])])) as Record<BudgetChannel, string>, currencyCode };
  }

  async put(ctx: RequestContext, body: unknown) {
    const b = parse(MarketingSettingsInput, body);
    const budgets: Record<string, string> = {};
    for (const c of BUDGET_CHANNELS) if (b.budgets[c] && BigInt(b.budgets[c]!) > 0n) budgets[c] = b.budgets[c]!;
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into marketing_settings (tenant_id, frequency_cap_enabled, frequency_cap_max, budgets, default_from_name, default_from_email, blocked_weekdays, blocked_dates, updated_by, updated_at)
      values (${ctx.tenantId}, ${b.frequencyCapEnabled}, ${b.frequencyCapMax}, ${JSON.stringify(budgets)}::jsonb, ${b.defaultFromName || null}, ${b.defaultFromEmail || null}, array(select jsonb_array_elements_text(${JSON.stringify([...new Set(b.blockedWeekdays)].sort())}::jsonb))::smallint[], array(select jsonb_array_elements_text(${JSON.stringify([...new Set(b.blockedDates)].sort())}::jsonb))::text[], ${ctx.memberId ?? null}, now())
      on conflict (tenant_id) do update set frequency_cap_enabled = excluded.frequency_cap_enabled, frequency_cap_max = excluded.frequency_cap_max, budgets = excluded.budgets, default_from_name = excluded.default_from_name, default_from_email = excluded.default_from_email, blocked_weekdays = excluded.blocked_weekdays, blocked_dates = excluded.blocked_dates, updated_by = excluded.updated_by, updated_at = now()`));
    await this.audit?.log(ctx, 'marketing.settings_changed', { payload: { frequencyCapEnabled: b.frequencyCapEnabled, frequencyCapMax: b.frequencyCapMax, budgetChannels: Object.keys(budgets), blockedWeekdays: b.blockedWeekdays, blockedDates: b.blockedDates.length } });
    return this.get(ctx);
  }
}
