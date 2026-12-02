import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { ChannelAccountsService, DRIVER_REGISTRY } from './accounts.service';
import { ChannelSendError, type DriverRegistry } from './spi';

type AccRow = { id: string; kind: string; provider: string; identifier: string | null; credentials_enc: string | null; config: Record<string, unknown> };

/**
 * One-time sign-in codes go straight to the SMS provider of a workspace the person belongs to. They are deliberately
 * not written to the inbox: a code in a conversation thread would be readable by every agent.
 */
@Injectable()
export class WorkspaceSmsCodeSender {
  constructor(
    private readonly db: DbService,
    private readonly accounts: ChannelAccountsService,
    @Inject(DRIVER_REGISTRY) private readonly registry: DriverRegistry,
  ) {}

  /** Returns false when none of the user's workspaces has an active SMS account. */
  async send(userId: string, to: string, text: string): Promise<boolean> {
    const tenants = await this.db.withUserTx(userId, (tx) => rows<{ tenant_id: string }>(tx, sql`select tenant_id from tenant_member where user_id = ${userId} and status = 'active' order by created_at limit 10`));
    let lastError: string | null = null;
    for (const { tenant_id } of tenants) {
      const accts = await this.db.withTenantTx(systemContext(tenant_id), (tx) =>
        rows<AccRow>(tx, sql`select id, kind, provider, identifier, credentials_enc, config from channel_account where kind = 'SMS' and status = 'ACTIVE' and deleted_at is null order by priority, created_at`),
      );
      for (const a of accts) {
        const driver = this.registry.get(a.kind as 'SMS', a.provider);
        if (!driver) continue;
        try {
          await driver.send(this.accounts.toDriverAccount(a), { to, text, route: 'TRANSACTIONAL', clientRef: `otp-${Date.now()}` });
          return true;
        } catch (e) {
          lastError = (e as Error).message;
          if (!(e instanceof ChannelSendError)) throw e;
        }
      }
    }
    if (lastError) throw new Error(`The SMS provider could not send the code: ${lastError}`);
    return false;
  }
}

