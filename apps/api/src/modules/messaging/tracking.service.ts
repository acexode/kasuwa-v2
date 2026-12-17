import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { PUBLIC_BASE_URL } from '../mail-common/tokens';
import { sql } from 'drizzle-orm';
import { DbService, row, type Tx } from '../../core/db/db.service';
import { withTenantOwnerTx } from '../mail-common/owner-tx';
import type { EventEnrichment } from '../campaigns/event-enrichment';
import { instrumentHtml, isBotUserAgent } from './tracking-html';

export type TrackedRef = { tenantId: string; messageId?: string | null; deliveryId?: string | null };

export const newCode = (): string => randomBytes(9).toString('base64url');

/** Short links, open pixel and click redirect for 1:1 mail and campaigns. */
@Injectable()
export class TrackingService {
  constructor(private readonly db: DbService, @Optional() @Inject(PUBLIC_BASE_URL) readonly publicBaseUrl: string = process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100') {}

  pixelUrl(code: string): string {
    return `${this.publicBaseUrl}/api/v1/t/o/${code}.gif`;
  }

  clickUrl(code: string): string {
    return `${this.publicBaseUrl}/api/v1/t/c/${code}`;
  }

  /** Rewrites links and adds the pixel inside the caller's tenant transaction. */
  async instrument(tx: Tx, ref: TrackedRef, html: string, opts: { opens: boolean; clicks: boolean }): Promise<{ html: string; codes: string[] }> {
    const pending: { code: string; url: string }[] = [];
    let openCode: string | undefined;
    if (opts.opens) {
      openCode = newCode();
      pending.push({ code: openCode, url: '' });
    }
    const out = instrumentHtml(html, {
      trackClicks: opts.clicks,
      pixelUrl: openCode ? this.pixelUrl(openCode) : undefined,
      makeLink: (target) => {
        const code = newCode();
        pending.push({ code, url: target });
        return this.clickUrl(code);
      },
    });
    for (const p of pending) {
      await tx.execute(
        sql`insert into short_link (code, tenant_id, target_url, message_id, delivery_id) values (${p.code}, ${ref.tenantId}, ${p.url}, ${ref.messageId ?? null}, ${ref.deliveryId ?? null})`,
      );
    }
    return { html: out, codes: pending.map((p) => p.code) };
  }

  /** Attaches links created before the message row existed. */
  async attach(tx: Tx, codes: string[], messageId: string): Promise<void> {
    if (!codes.length) return;
    await tx.execute(sql`update short_link set message_id = ${messageId} where code in (select jsonb_array_elements_text(${JSON.stringify(codes)}::jsonb))`);
  }

  /** Records an open or click. Returns the redirect target for clicks. Bot hits are stored but flagged and never counted. */
  async record(kind: 'open' | 'click', code: string, userAgent: string | null, enrich?: EventEnrichment): Promise<{ target: string | null }> {
    const link = await row<{ tenant_id: string; target_url: string; message_id: string | null; delivery_id: string | null }>(
      this.db.ownerDb,
      sql`select tenant_id, target_url, message_id, delivery_id from short_link where code = ${code}`,
    );
    if (!link) return { target: null };
    const bot = isBotUserAgent(userAgent) && kind === 'open' ? true : /bot|scanner|safelinks|proofpoint|mimecast|barracuda/i.test(userAgent ?? '');
    await withTenantOwnerTx(this.db, link.tenant_id, async (tx) => {
      await tx.execute(
        sql`insert into email_event (tenant_id, kind, message_id, delivery_id, link_code, is_bot, user_agent, detail, country, region, city, is_apple_mpp)
            values (${link.tenant_id}, ${kind}, ${link.message_id}, ${link.delivery_id}, ${code}, ${bot}, ${userAgent}, ${JSON.stringify({ target: link.target_url })}::jsonb,
              ${enrich?.country ?? null}, ${enrich?.region ?? null}, ${enrich?.city ?? null}, ${enrich?.isAppleMpp ?? false})`,
      );
      if (!bot && link.delivery_id) {
        const col = kind === 'open' ? sql`opened_at` : sql`clicked_at`;
        await tx.execute(sql`update campaign_delivery set ${col} = coalesce(${col}, now()) where id = ${link.delivery_id}`);
      }
    });
    return { target: kind === 'click' ? link.target_url : null };
  }

  /** Per-message tracking counts (human events only). */
  async stats(tx: Tx, tenantId: string, messageId: string): Promise<{ opens: number; clicks: number; botEvents: number }> {
    const r = await row<{ opens: string; clicks: string; bots: string }>(
      tx,
      sql`select count(*) filter (where kind = 'open' and not is_bot)::text opens, count(*) filter (where kind = 'click' and not is_bot)::text clicks,
          count(*) filter (where is_bot)::text bots from email_event where tenant_id = ${tenantId} and message_id = ${messageId}`,
    );
    return { opens: Number(r?.opens ?? 0), clicks: Number(r?.clicks ?? 0), botEvents: Number(r?.bots ?? 0) };
  }
}

export const TRANSPARENT_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
