import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { notFound, parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CAMPAIGN_SECRET } from '../campaigns/campaigns.service';
import { writeTimeline } from '../workflows/timeline';
import { ActivityService } from './activity.service';
import { AttributionService, touchFromParams } from './attribution.service';

const TOKEN_DAYS = 90;
const TIMELINE_COALESCE_MINUTES = 30;

export const PageViewInput = z.object({
  visitorId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  url: z.string().url().max(2000),
  title: z.string().max(300).optional(),
  referrer: z.string().max(2000).optional(),
  token: z.string().max(500).optional(),
  utm: z.record(z.string(), z.string().max(200)).optional(),
});

/** Signed link token: lets an email link tell the tracking snippet which contact is visiting. It expires so forwarded links go stale. */
export function signLinkToken(secret: string, tenantId: string, personId: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ t: tenantId, p: personId, x: now + TOKEN_DAYS * 86_400_000 })).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(`ident:${body}`).digest('base64url')}`;
}

export function verifyLinkToken(secret: string, token: string, now = Date.now()): { t: string; p: string } | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(`ident:${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { t: string; p: string; x: number };
    return p.x > now ? { t: p.t, p: p.p } : null;
  } catch {
    return null;
  }
}

@Injectable()
export class VisitorsService {
  constructor(
    private readonly db: DbService,
    private readonly activity: ActivityService,
    private readonly attribution: AttributionService,
    @Inject(CAMPAIGN_SECRET) private readonly secret: string,
  ) {}

  /** The tenant's public site key, created on first use. */
  async siteKey(ctx: RequestContext): Promise<string> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const k = await row<{ site_key: string }>(tx, sql`select site_key from marketing_site where tenant_id = ${ctx.tenantId}`);
      if (k) return k.site_key;
      const key = randomBytes(18).toString('base64url');
      await tx.execute(sql`insert into marketing_site (tenant_id, site_key) values (${ctx.tenantId}, ${key})`);
      return key;
    });
  }

  /** Site key if the tenant has enabled tracking (landing pages include the snippet only then). */
  async siteKeyOf(tenantId: string): Promise<string | null> {
    return (await row<{ site_key: string }>(this.db.ownerDb, sql`select site_key from marketing_site where tenant_id = ${tenantId}`))?.site_key ?? null;
  }

  async linkToken(ctx: RequestContext, personId: string): Promise<string> {
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) throw notFound('Contact not found');
    });
    return signLinkToken(this.secret, ctx.tenantId, personId);
  }

  private async tenantOf(siteKey: string): Promise<string> {
    const s = await row<{ tenant_id: string }>(this.db.ownerDb, sql`select tenant_id from marketing_site where site_key = ${siteKey}`);
    if (!s) throw notFound('Unknown site');
    return s.tenant_id;
  }

  /** Public page-view beacon. Known visitors get a timeline entry (at most one per path per half hour) and a page_visited activity. */
  async pageView(siteKey: string, raw: unknown): Promise<{ identified: boolean }> {
    const b = parse(PageViewInput, raw);
    const tenantId = await this.tenantOf(siteKey);
    const ctx = systemContext(tenantId);
    const url = new URL(b.url);
    const tok = b.token ? verifyLinkToken(this.secret, b.token) : null;
    const res = await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into web_visitor (tenant_id, visitor_id) values (${tenantId}, ${b.visitorId}) on conflict (tenant_id, visitor_id) do update set last_seen = now()`);
      if (tok && tok.t === tenantId && (await row(tx, sql`select 1 from person where id = ${tok.p} and deleted_at is null`))) {
        await tx.execute(sql`update web_visitor set person_id = ${tok.p} where tenant_id = ${tenantId} and visitor_id = ${b.visitorId}`);
        await tx.execute(sql`update page_view set person_id = ${tok.p} where tenant_id = ${tenantId} and visitor_id = ${b.visitorId} and person_id is null`);
      }
      const v = await row<{ person_id: string | null }>(tx, sql`select person_id from web_visitor where tenant_id = ${tenantId} and visitor_id = ${b.visitorId}`);
      const personId = v?.person_id ?? null;
      const utm = { ...Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith('utm_'))), ...(b.utm ?? {}) };
      const pv = await row<{ id: string }>(tx, sql`insert into page_view (tenant_id, visitor_id, person_id, url, path, title, referrer, utm) values (${tenantId}, ${b.visitorId}, ${personId}, ${b.url}, ${url.pathname}, ${b.title ?? null}, ${b.referrer ?? null}, ${JSON.stringify(utm)}::jsonb) returning id`);
      let isNewActivity = false;
      if (personId) {
        // Coalesce on what the timeline already shows (not on page_view, which back-fills when a visitor is first identified).
        const recent = await row(tx, sql`select 1 from timeline_activity where tenant_id = ${tenantId} and target_object = 'person' and target_id = ${personId} and name = 'marketing.page-visited' and properties->>'path' = ${url.pathname} and created_at > now() - make_interval(mins => ${TIMELINE_COALESCE_MINUTES})`);
        if (!recent) {
          await writeTimeline(tx, ctx, { name: 'marketing.page-visited', targetObject: 'person', targetId: personId, properties: { url: b.url, path: url.pathname, title: b.title ?? null, referrer: b.referrer ?? null } });
          isNewActivity = await this.activity.record(tx, tenantId, personId, 'page_visited', { refType: 'page_view', refId: pv!.id, detail: { path: url.pathname } });
        }
        const touch = touchFromParams(utm, { channel: 'web', visitorId: b.visitorId, refType: 'page_view', refId: pv!.id });
        if (touch) await this.attribution.recordTouch(tx, tenantId, personId, touch);
      }
      return { personId, isNewActivity };
    });
    if (res.personId && res.isNewActivity) await this.activity.afterRecord(tenantId, res.personId, 'page_visited', { path: url.pathname });
    return { identified: !!res.personId };
  }

  /** A form submission proves who the visitor is: link the browser id (and its earlier anonymous visits) to the contact. */
  async identifyFromForm(tx: Tx, tenantId: string, visitorId: string, personId: string): Promise<void> {
    await tx.execute(sql`insert into web_visitor (tenant_id, visitor_id, person_id) values (${tenantId}, ${visitorId}, ${personId}) on conflict (tenant_id, visitor_id) do update set person_id = excluded.person_id, last_seen = now()`);
    await tx.execute(sql`update page_view set person_id = ${personId} where tenant_id = ${tenantId} and visitor_id = ${visitorId} and person_id is null`);
  }

  /** Recent visits of a contact (shown beside the timeline). */
  async visits(ctx: RequestContext, personId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) throw notFound('Contact not found');
      return rows(tx, sql`select url, path, title, referrer, utm, occurred_at as "occurredAt" from page_view where tenant_id = ${ctx.tenantId} and person_id = ${personId} order by occurred_at desc limit 100`);
    });
  }
}
