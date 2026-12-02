import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { forbidden, notFound, parse, ProblemException } from '../../core/http/problem';
import { FilesService } from '../files/files.service';
import { pgArray } from '../portal/pg';
import { portalSystemContext, type PortalPrincipal } from '../portal/portal-auth';
import { LEAD_PORT, PRICING_PORT, type LeadPort, type PricingPort } from '../portal/ports';
import { leadSchema } from './lead-distribution.service';
import { tierRank } from './standard-objects';

type AssetRow = { id: string; name: string; description: string | null; category: string | null; file_id: string | null; url: string | null; min_tier: string };

@Injectable()
export class PartnerPortalService {
  constructor(
    private readonly dbs: DbService,
    private readonly files: FilesService,
    @Optional() @Inject(LEAD_PORT) private readonly leadPort?: LeadPort,
    @Optional() @Inject(PRICING_PORT) private readonly pricing?: PricingPort,
  ) {}

  private partnerOf(p: PortalPrincipal): string {
    if (p.portalKind !== 'partner' || !p.partnerId) throw forbidden('This portal user does not belong to a partner');
    return p.partnerId;
  }

  async overview(p: PortalPrincipal) {
    const partnerId = this.partnerOf(p);
    return this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const partner = await row<{ id: string; name: string; tier: string; status: string; region: string | null }>(tx, sql`select id, name, tier, status, region from partner where id = ${partnerId} and deleted_at is null`);
      if (!partner) throw notFound('Partner not found');
      const deals = await rows<{ status: string; n: number }>(tx, sql`select status, count(*)::int as n from deal_registration where partner_id = ${partnerId} and deleted_at is null group by status`);
      const leads = await row<{ n: number }>(tx, sql`select count(*)::int as n from partner_lead_assignment where partner_id = ${partnerId} and status = 'OFFERED'`);
      const mdf = await rows<{ status: string; n: number }>(tx, sql`select status, count(*)::int as n from mdf_request where partner_id = ${partnerId} and deleted_at is null group by status`);
      return {
        partner: { id: partner.id, name: partner.name, tier: partner.tier, status: partner.status, region: partner.region },
        deals: Object.fromEntries(deals.map((d) => [d.status, d.n])), mdf: Object.fromEntries(mdf.map((d) => [d.status, d.n])), leadsWaiting: leads?.n ?? 0,
      };
    });
  }

  async assets(p: PortalPrincipal) {
    const partnerId = this.partnerOf(p);
    return this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const partner = await row<{ tier: string }>(tx, sql`select tier from partner where id = ${partnerId}`);
      const all = await rows<AssetRow>(tx, sql`select id, name, description, category, file_id, url, min_tier from partner_asset where deleted_at is null and is_published order by category nulls last, name`);
      return all.filter((a) => tierRank(a.min_tier) <= tierRank(partner?.tier)).map((a) => ({ id: a.id, name: a.name, description: a.description, category: a.category, hasFile: !!a.file_id, url: a.url, minTier: a.min_tier }));
    });
  }

  async assetDownload(p: PortalPrincipal, id: string) {
    const partnerId = this.partnerOf(p);
    const a = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const partner = await row<{ tier: string }>(tx, sql`select tier from partner where id = ${partnerId}`);
      const r = await row<AssetRow>(tx, sql`select id, name, description, category, file_id, url, min_tier from partner_asset where id = ${id} and deleted_at is null and is_published`);
      return r && tierRank(r.min_tier) <= tierRank(partner?.tier) ? r : null;
    });
    if (!a) throw notFound('Asset not found');
    if (a.url && !a.file_id) return { url: a.url };
    if (!a.file_id) throw notFound('This asset has no file');
    return this.files.downloadUrl(portalSystemContext(p.tenantId, p.portalUserId), a.file_id);
  }

  /** Opportunities the partner brought in: only those linked to the partner's own approved registrations. */
  async opportunities(p: PortalPrincipal) {
    const partnerId = this.partnerOf(p);
    const links = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) =>
      rows<{ id: string; opportunity_id: string }>(tx, sql`select id, opportunity_id from deal_registration where partner_id = ${partnerId} and opportunity_id is not null and deleted_at is null`));
    if (!links.length) return { data: [], meta: { quotesAvailable: !!this.pricing } };
    const ids = links.map((l) => l.opportunity_id);
    // Opportunities are tenant data the portal context cannot see; the id list above is the whole authorisation.
    const opps = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) =>
      rows<{ id: string; name: string; stage: string; amount: unknown; close_date: string | null }>(tx, sql`select id, name, stage, amount, close_date from opportunity where deleted_at is null and id = any(${pgArray(ids)}::uuid[])`));
    const quotes = this.pricing ? await this.pricing.quotesForOpportunities(p.tenantId, opps.map((o) => o.id)) : [];
    const own = new Set(ids);
    return {
      data: opps.filter((o) => own.has(o.id)).map((o) => ({
        id: o.id, name: o.name, stage: o.stage, amount: o.amount, closeDate: o.close_date, registrationId: links.find((l) => l.opportunity_id === o.id)!.id,
        quotes: quotes.filter((q) => q.opportunityId === o.id).map((q) => ({ id: q.id, number: q.number, status: q.status, total: q.total })),
      })),
      meta: { quotesAvailable: !!this.pricing },
    };
  }

  /**
   * One quote on an opportunity the partner registered: header and lines. Only quotes that have left draft and review are visible,
   * and the partner must hold an approved registration pointing at the quote's opportunity.
   */
  async quote(p: PortalPrincipal, id: string) {
    const partnerId = this.partnerOf(p);
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const q = await this.dbs.withTenantTx(ctx, async (tx) => {
      const h = await row<{ id: string; quote_number: string | null; name: string; status: string; version: number; currency: string; expiry_date: string | null; sent_at: string | null; terms: string | null; subtotal: unknown; discount_total: unknown; tax_total: unknown; total: unknown; opportunity_id: string | null; opp_name: string | null }>(tx, sql`
        select q.id, q.quote_number, q.name, q.status, q.version, q.currency, q.expiry_date::text, q.sent_at, q.terms, q.subtotal, q.discount_total, q.tax_total, q.total, q.opportunity_id,
          (select name from opportunity o where o.id = q.opportunity_id) as opp_name
        from quote q where q.id = ${id} and q.deleted_at is null and q.status not in ('DRAFT', 'IN_REVIEW')
          and exists (select 1 from deal_registration d where d.partner_id = ${partnerId} and d.opportunity_id = q.opportunity_id and d.deleted_at is null)`);
      if (!h) return null;
      const lines = await rows<{ description: string | null; quantity: string; unit_price: unknown; discount_pct: string; line_total: unknown; product: string | null }>(tx, sql`
        select l.description, l.quantity::text as quantity, l.unit_price, l.discount_pct::text as discount_pct, l.line_total, (select name from product pr where pr.id = l.product_id) as product
        from quote_line l where l.quote_id = ${id} and l.deleted_at is null and l.parent_line_id is null order by l.created_at`);
      return { h, lines };
    });
    if (!q) throw notFound('Quote not found');
    return {
      id: q.h.id, number: q.h.quote_number, name: q.h.name, status: q.h.status, version: q.h.version, currency: q.h.currency, expiryDate: q.h.expiry_date, sentAt: q.h.sent_at ? toIso(q.h.sent_at) : null,
      terms: q.h.terms, opportunity: q.h.opp_name, subtotal: q.h.subtotal, discountTotal: q.h.discount_total, taxTotal: q.h.tax_total, total: q.h.total,
      lines: q.lines.map((l) => ({ description: l.description || l.product || '', quantity: l.quantity, unitPrice: l.unit_price, discountPct: l.discount_pct, lineTotal: l.line_total })),
    };
  }

  async team(p: PortalPrincipal) {
    const partnerId = this.partnerOf(p);
    const r = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) =>
      rows<{ id: string; email: string; name: string; role_key: string; status: string; last_login_at: string | null }>(tx, sql`select id, email, name, role_key, status, last_login_at from portal_user where partner_id = ${partnerId} order by name`));
    return r.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role_key, status: u.status, lastLoginAt: u.last_login_at ? toIso(u.last_login_at) : null }));
  }

  async referral(p: PortalPrincipal, input: unknown) {
    const partnerId = this.partnerOf(p);
    const lead = parse(leadSchema, input);
    if (!this.leadPort) throw new ProblemException(503, 'Service Unavailable', 'Lead capture is not available yet', undefined, 'not-available');
    const r = await this.leadPort.captureLead(p.tenantId, { firstName: lead.firstName, lastName: lead.lastName, companyName: lead.companyName, email: lead.email, phone: lead.phone, message: lead.message }, { channel: 'partner_referral', partnerId, portalUserId: p.portalUserId });
    return { referred: true, deduped: r.deduped };
  }
}

