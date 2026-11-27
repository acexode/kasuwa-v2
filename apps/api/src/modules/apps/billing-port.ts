import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../../core/request-context/request-context';
import { UsageService } from '../usage/usage.service';
import { AppsError } from './errors';
import { SqlBillingPort } from './defaults';
import type { AppBillingPort } from './ports';

/** Credits an app charge consumes: 1 unit = 1 credit (the app's `creditsPerUnit` is applied by the SDK caller). */
export const APP_CREDITS_KIND = 'app_credits';

/**
 * S8 metered billing on top of S7 credits. The charge is still recorded in `app_credit_charge` (per installation ledger);
 * it is also checked against the tenant's balance/limits and deducted as a `app_credits` usage event.
 */
@Injectable()
export class UsageBillingPort implements AppBillingPort {
  constructor(private readonly ledger: SqlBillingPort, private readonly usage: UsageService) {}

  async recordUsage(ctx: RequestContext, u: { installationId: string; appSlug: string; units: number; reason?: string }): Promise<{ balance: number }> {
    if (!(u.units > 0) || !Number.isFinite(u.units)) throw new AppsError('invalid_units', 'units must be a positive number', 422);
    const gate = await this.usage.check({ tenantId: ctx.tenantId, metric: APP_CREDITS_KIND, quantity: u.units, subjects: [{ type: 'tenant', id: ctx.tenantId }] });
    if (!gate.allowed) throw new AppsError(gate.reason ?? 'no_credits', `This workspace cannot be charged right now (${gate.reason ?? 'no credits'})`, 402);
    // The rate table has no price for app credits, so the credit gate inside `check` is skipped: enforce the balance here.
    const before = await this.usage.balance(ctx.tenantId);
    if (before.grants.length && before.balance < u.units) throw new AppsError('no_credits', 'This workspace does not have enough credits for that charge', 402);
    const ledger = await this.ledger.recordUsage(ctx, u);
    await this.usage.record({ tenantId: ctx.tenantId, kind: APP_CREDITS_KIND, quantity: u.units, credits: u.units, meta: { installationId: u.installationId, app: u.appSlug, reason: u.reason ?? null } });
    // With credit grants the real balance is S7's; without them the ledger running total is all there is.
    const b = await this.usage.balance(ctx.tenantId);
    return { balance: b.grants.length ? b.balance : ledger.balance };
  }

  async onInstall(ctx: RequestContext, app: { slug: string; billing: unknown }): Promise<void> {
    await this.ledger.onInstall();
    void ctx; void app;
  }
}
