import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';

export type Settlement = { bankName: string; accountLast4: string; payoutTime: string; payoutDays: 'DAILY' | 'WEEKDAYS'; timeZone: string };
export type SettlementInput = { bankName: string; accountLast4: string; payoutTime: string; payoutDays: 'DAILY' | 'WEEKDAYS'; timeZone?: string };

/** The bank account payouts land in. Only the bank name and the last four digits are ever stored. */
@Injectable()
export class SettlementService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  async getIn(tx: Tx): Promise<Settlement | null> {
    return (await row<Settlement>(tx, sql`select bank_name as "bankName", account_last4 as "accountLast4", payout_time as "payoutTime", payout_days as "payoutDays", time_zone as "timeZone" from payment_settlement`)) ?? null;
  }

  get(ctx: RequestContext): Promise<Settlement | null> {
    return this.dbs.withTenantTx(ctx, (tx) => this.getIn(tx));
  }

  async save(ctx: RequestContext, input: SettlementInput): Promise<Settlement> {
    const saved = await this.dbs.withTenantTx(ctx, async (tx) => (await row<Settlement>(tx, sql`insert into payment_settlement (tenant_id, bank_name, account_last4, payout_time, payout_days, time_zone)
      values (${ctx.tenantId}, ${input.bankName}, ${input.accountLast4}, ${input.payoutTime}, ${input.payoutDays}, ${input.timeZone ?? 'Africa/Lagos'})
      on conflict (tenant_id) do update set bank_name = excluded.bank_name, account_last4 = excluded.account_last4, payout_time = excluded.payout_time,
        payout_days = excluded.payout_days, time_zone = excluded.time_zone, updated_at = now()
      returning bank_name as "bankName", account_last4 as "accountLast4", payout_time as "payoutTime", payout_days as "payoutDays", time_zone as "timeZone"`))!);
    await this.audit.log(ctx, 'admin.payment_settlement_changed', { object: 'payment_settlement', payload: { bankName: saved.bankName, accountLast4: saved.accountLast4, payoutTime: saved.payoutTime, payoutDays: saved.payoutDays } });
    return saved;
  }
}
