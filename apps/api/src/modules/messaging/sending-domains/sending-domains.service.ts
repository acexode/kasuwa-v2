import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import { systemContext, type RequestContext } from '../../../core/request-context/request-context';
import { SECRET_BOX, type SecretBox } from '../../mail-common/secret-box';
import { json } from '../../mail-common/sql';
import type { DnsRecord, SendingDomainDriver } from './drivers';

export const SENDING_DOMAIN_DRIVERS = Symbol('SENDING_DOMAIN_DRIVERS');

export type SendingDomain = { id: string; domain: string; driver: string; status: 'pending' | 'verified' | 'failed'; dkim_selector: string; records: DnsRecord[]; verified_at: string | null; last_checked_at: string | null };

const COLS = sql`id, domain, driver, status, dkim_selector, records, verified_at, last_checked_at`;

@Injectable()
export class SendingDomainsService {
  constructor(
    private readonly db: DbService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(SENDING_DOMAIN_DRIVERS) private readonly drivers: Record<string, SendingDomainDriver>,
  ) {}

  list(ctx: RequestContext): Promise<SendingDomain[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<SendingDomain>(tx, sql`select ${COLS} from sending_domain where tenant_id = ${ctx.tenantId} order by created_at`));
  }

  async create(ctx: RequestContext, domain: string, driverName = 'log'): Promise<SendingDomain> {
    const d = domain.trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) throw new Error('Invalid domain name');
    const driver = this.drivers[driverName];
    if (!driver) throw new Error(`Unknown sending-domain driver "${driverName}"`);
    const selector = `kasuwa${Date.now().toString(36)}`;
    const reg = await driver.register(d, selector);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<SendingDomain>(
        tx,
        sql`insert into sending_domain (tenant_id, domain, driver, dkim_selector, dkim_private_key_enc, records)
            values (${ctx.tenantId}, ${d}, ${driverName}, ${selector}, ${reg.dkimPrivateKey ? this.box.encrypt(reg.dkimPrivateKey) : reg.providerId ? this.box.encrypt(`provider:${reg.providerId}`) : null}, ${json(reg.records)})
            returning ${COLS}`,
      );
      return r!;
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from sending_domain where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }

  /** Re-checks one domain. Used by the settings page "Verify" button and the cron. */
  async verify(ctx: RequestContext, id: string): Promise<SendingDomain> {
    const cur = await this.db.withTenantTx(ctx, (tx) => row<SendingDomain & { dkim_private_key_enc: string | null }>(tx, sql`select ${COLS}, dkim_private_key_enc from sending_domain where id = ${id} and tenant_id = ${ctx.tenantId}`));
    if (!cur) throw new Error('Sending domain not found');
    const driver = this.drivers[cur.driver]!;
    const provider = cur.dkim_private_key_enc ? this.box.decrypt(cur.dkim_private_key_enc) : '';
    const result = await driver.verify(cur.domain, cur.dkim_selector, cur.records, provider.startsWith('provider:') ? provider.slice(9) : undefined);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<SendingDomain>(
        tx,
        sql`update sending_domain set status = ${result.status}, records = ${json(result.records)}, last_checked_at = now(),
            verified_at = case when ${result.status} = 'verified' then coalesce(verified_at, now()) else null end
            where id = ${id} returning ${COLS}`,
      );
      return r!;
    });
  }

  /** Cron: re-verify pending domains for a tenant. Errors on one domain never stop the rest. */
  async verifyPending(tenantId: string): Promise<{ checked: number; verified: number }> {
    const ctx = systemContext(tenantId);
    const pending = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from sending_domain where tenant_id = ${tenantId} and status = 'pending'`));
    let verified = 0;
    for (const p of pending) {
      try {
        if ((await this.verify(ctx, p.id)).status === 'verified') verified++;
      } catch {
        // provider outage: retry on the next tick
      }
    }
    return { checked: pending.length, verified };
  }

  /** The tenant may send as `address` only when its domain is verified. */
  async canSendFrom(ctx: RequestContext, address: string): Promise<boolean> {
    const domain = address.split('@')[1]?.toLowerCase();
    if (!domain) return false;
    return this.db.withTenantTx(ctx, async (tx) => !!(await row(tx, sql`select 1 from sending_domain where tenant_id = ${ctx.tenantId} and domain = ${domain} and status = 'verified'`)));
  }
}
