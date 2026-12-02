import { Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { UsageService } from '../usage/usage.service';
import type { MailAddress, MailerMessage } from './mailer/mailer';

export type SendingSettings = { defaultFromName: string | null; defaultFromEmail: string | null; replyTo: string | null; trackOpens: boolean; trackClicks: boolean };
export const DEFAULT_SENDING: SendingSettings = { defaultFromName: null, defaultFromEmail: null, replyTo: null, trackOpens: true, trackClicks: true };

const Addr = z.string().trim().toLowerCase().email().max(254).or(z.literal('')).nullable().optional();
export const SendingSettingsInput = z.object({
  defaultFromName: z.string().trim().max(120).nullable().optional(),
  defaultFromEmail: Addr,
  replyTo: Addr,
  trackOpens: z.boolean(),
  trackClicks: z.boolean(),
});

export type SendGateResult = { ok: true } | { ok: false; reason: 'sender_domain_not_verified' | 'usage_limit'; detail: string };

const addressOf = (a: MailAddress | undefined): string | null => (a === undefined ? null : typeof a === 'string' ? a : a.email);

/**
 * Workspace rules every outgoing email shares: the default sender and reply-to, whether opens and clicks are tracked,
 * "mail only leaves from a verified sending domain" and the monthly email limit. Campaigns, journeys and workflow emails all ask here.
 */
@Injectable()
export class SendingPolicyService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, @Optional() private readonly usage?: UsageService) {}

  async getIn(tx: Tx, tenantId: string): Promise<SendingSettings> {
    const r = await row<{ default_from_name: string | null; default_from_email: string | null; reply_to: string | null; track_opens: boolean; track_clicks: boolean }>(
      tx, sql`select default_from_name, default_from_email, reply_to, track_opens, track_clicks from email_sending_settings where tenant_id = ${tenantId}`);
    return r ? { defaultFromName: r.default_from_name, defaultFromEmail: r.default_from_email, replyTo: r.reply_to, trackOpens: r.track_opens, trackClicks: r.track_clicks } : { ...DEFAULT_SENDING };
  }

  forTenant(tenantId: string): Promise<SendingSettings> {
    return this.db.withTenantTx(systemContext(tenantId), (tx) => this.getIn(tx, tenantId));
  }

  get(ctx: RequestContext): Promise<SendingSettings> {
    return this.db.withTenantTx(ctx, (tx) => this.getIn(tx, ctx.tenantId));
  }

  async put(ctx: RequestContext, body: unknown): Promise<SendingSettings> {
    const b = parse(SendingSettingsInput, body);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into email_sending_settings (tenant_id, default_from_name, default_from_email, reply_to, track_opens, track_clicks, updated_by, updated_at)
      values (${ctx.tenantId}, ${b.defaultFromName || null}, ${b.defaultFromEmail || null}, ${b.replyTo || null}, ${b.trackOpens}, ${b.trackClicks}, ${ctx.memberId ?? null}, now())
      on conflict (tenant_id) do update set default_from_name = excluded.default_from_name, default_from_email = excluded.default_from_email, reply_to = excluded.reply_to,
        track_opens = excluded.track_opens, track_clicks = excluded.track_clicks, updated_by = excluded.updated_by, updated_at = now()`));
    await this.audit.log(ctx, 'email.sending_settings_changed', { payload: { trackOpens: b.trackOpens, trackClicks: b.trackClicks, hasDefaultSender: !!b.defaultFromEmail, hasReplyTo: !!b.replyTo } });
    return this.get(ctx);
  }

  /** Once a workspace registers sending domains, mail may only go out from a verified one. */
  async senderBlocked(tx: Tx, fromEmail: string | null): Promise<boolean> {
    if (!fromEmail) return false;
    const domains = await rows<{ domain: string; status: string }>(tx, sql`select domain, status from sending_domain`);
    if (domains.length === 0) return false;
    const d = fromEmail.split('@')[1]?.toLowerCase();
    return !domains.some((x) => x.domain.toLowerCase() === d && x.status === 'verified');
  }

  /** Fills the workspace default sender and reply-to where the message names none. */
  withDefaults<M extends Pick<MailerMessage, 'from' | 'replyTo'>>(msg: M, s: SendingSettings): M {
    const from = msg.from ?? (s.defaultFromEmail ? (s.defaultFromName ? { email: s.defaultFromEmail, name: s.defaultFromName } : s.defaultFromEmail) : undefined);
    const replyTo = msg.replyTo ?? s.replyTo ?? undefined;
    return { ...msg, ...(from ? { from } : {}), ...(replyTo ? { replyTo } : {}) };
  }

  /** The two checks that come before any send: the sending-domain rule and the monthly email limit. */
  async gate(tenantId: string, from: MailAddress | undefined, tx?: Tx): Promise<SendGateResult> {
    const blocked = tx ? await this.senderBlocked(tx, addressOf(from)) : await this.db.withTenantTx(systemContext(tenantId), (t) => this.senderBlocked(t, addressOf(from)));
    if (blocked) {
      return { ok: false, reason: 'sender_domain_not_verified', detail: 'The sender address is on a domain that is not verified yet. Verify it in Settings > Sending domains.' };
    }
    if (this.usage) {
      const g = await this.usage.check({ tenantId, metric: 'email_sent', quantity: 1 });
      if (!g.allowed) return { ok: false, reason: 'usage_limit', detail: `The monthly email limit is reached (${g.reason ?? 'limit'}).` };
    }
    return { ok: true };
  }

  /** Books one sent email against the workspace's monthly email usage. */
  async recordSent(tenantId: string, meta: Record<string, unknown> = {}): Promise<void> {
    await this.usage?.record({ tenantId, kind: 'email_sent', quantity: 1, meta }).catch(() => undefined);
  }
}
