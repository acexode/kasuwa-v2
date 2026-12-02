import { isReservedSlug } from '../../core/tenancy/reserved-slugs';
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, conflict, notFound } from '../security/errors';
import { emitEvent } from '../security/settings.service';

const Origin = z.string().url().refine((u) => /^https?:\/\/[^/]+$/.test(u), 'Use an origin like https://example.com');

export const WorkspacePatch = z
  .object({
    name: z.string().trim().min(1).max(80),
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/),
    logoUrl: z.string().url().nullable(),
    defaultLocale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
    defaultCurrency: z.string().regex(/^[A-Z]{3}$/),
    defaultTimeZone: z.string().refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Unknown time zone'),
    trashRetentionDays: z.number().int().min(1).max(365),
    embedAllowlist: z.array(Origin).max(50),
    languages: z.array(z.object({ code: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/), name: z.string().trim().min(1).max(60) })).min(1).max(20)
      .refine((l) => new Set(l.map((x) => x.code)).size === l.length, 'Each language code can appear once'),
  })
  .partial()
  .strict();

export type WorkspaceLanguage = { code: string; name: string };
/** Languages articles can be written in until the workspace sets its own list. */
export const DEFAULT_LANGUAGES: WorkspaceLanguage[] = [{ code: 'en', name: 'English' }, { code: 'pcm', name: 'Nigerian Pidgin' }, { code: 'yo', name: 'Yorùbá' }, { code: 'ha', name: 'Hausa' }];

export type Workspace = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  defaultLocale: string;
  defaultCurrency: string;
  defaultTimeZone: string;
  trashRetentionDays: number;
  embedAllowlist: string[];
  languages: WorkspaceLanguage[];
  /** Where the workspace's data is stored (tenant.region code). */
  region: string;
  createdAt: string;
};

type TenantRow = { id: string; name: string; slug: string; default_locale: string; default_currency: string; default_time_zone: string; settings: Record<string, unknown>; region: string; created_at: Date | string };
const present = (t: TenantRow): Workspace => ({
  id: t.id,
  name: t.name,
  slug: t.slug,
  logoUrl: (t.settings.logoUrl as string | undefined) ?? null,
  defaultLocale: t.default_locale,
  defaultCurrency: t.default_currency,
  defaultTimeZone: t.default_time_zone,
  trashRetentionDays: (t.settings.trashRetentionDays as number | undefined) ?? 30,
  embedAllowlist: (t.settings.embedAllowlist as string[] | undefined) ?? [],
  languages: (t.settings.languages as WorkspaceLanguage[] | undefined) ?? DEFAULT_LANGUAGES,
  region: t.region,
  createdAt: new Date(t.created_at).toISOString(),
});

@Injectable()
export class WorkspaceService {
  constructor(private readonly db: DbService) {}

  /** What a customer-facing page may show about the workspace: its name, logo and policy links. Nothing else leaves the tenant row. */
  async publicBranding(slug: string) {
    const t = await this.db.withGlobalTx((tx) => row<{ name: string; slug: string; status: string; settings: { logoUrl?: string; legal?: { privacyPolicyUrl?: string; termsUrl?: string } } }>(tx, sql`select name, slug, status, settings from tenant where slug = ${slug.toLowerCase()}`));
    if (!t || t.status !== 'active') throw notFound('Workspace not found');
    const https = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : null);
    return { name: t.name, slug: t.slug, logoUrl: https(t.settings?.logoUrl), privacyPolicyUrl: https(t.settings?.legal?.privacyPolicyUrl), termsUrl: https(t.settings?.legal?.termsUrl) };
  }

  async get(ctx: RequestContext): Promise<Workspace> {
    const t = await this.db.withGlobalTx((tx) => row<TenantRow>(tx, sql`select * from tenant where id = ${ctx.tenantId}`));
    if (!t) throw notFound('Workspace');
    return present(t);
  }

  /** The workspace's article languages; the default four when none are set. */
  async languages(ctx: RequestContext): Promise<WorkspaceLanguage[]> {
    const t = await this.db.withGlobalTx((tx) => row<{ settings: Record<string, unknown> }>(tx, sql`select settings from tenant where id = ${ctx.tenantId}`));
    return (t?.settings.languages as WorkspaceLanguage[] | undefined) ?? DEFAULT_LANGUAGES;
  }

  async update(ctx: RequestContext, input: unknown): Promise<Workspace> {
    const parsed = WorkspacePatch.safeParse(input);
    if (!parsed.success) throw badRequest('Invalid workspace settings', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const p = parsed.data;
    const settingsPatch: Record<string, unknown> = {};
    if (p.logoUrl !== undefined) settingsPatch.logoUrl = p.logoUrl;
    if (p.trashRetentionDays !== undefined) settingsPatch.trashRetentionDays = p.trashRetentionDays;
    if (p.embedAllowlist !== undefined) settingsPatch.embedAllowlist = p.embedAllowlist;
    if (p.languages !== undefined) settingsPatch.languages = p.languages;
    await this.db.withGlobalTx(async (tx) => {
      if (p.slug) {
        if (isReservedSlug(p.slug)) throw conflict('That workspace address is reserved');
        const taken = await row(tx, sql`select 1 as x from tenant where slug = ${p.slug} and id <> ${ctx.tenantId}`);
        if (taken) throw conflict('That workspace address is taken');
      }
      await tx.execute(sql`update tenant set
        name = coalesce(${p.name ?? null}, name), slug = coalesce(${p.slug ?? null}, slug),
        default_locale = coalesce(${p.defaultLocale ?? null}, default_locale), default_currency = coalesce(${p.defaultCurrency ?? null}, default_currency),
        default_time_zone = coalesce(${p.defaultTimeZone ?? null}, default_time_zone),
        settings = settings || ${JSON.stringify(settingsPatch)}::jsonb, updated_at = now() where id = ${ctx.tenantId}`);
    });
    await this.db.withTenantTx(ctx, (tx) => emitEvent(tx, ctx, 'workspace.updated', { changed: Object.keys(p) }));
    return this.get(ctx);
  }

  // --- custom domain ----------------------------------------------------------------
  async getDomain(ctx: RequestContext) {
    const d = await this.db.withTenantTx(ctx, (tx) => row<{ domain: string; verification_token: string; verified_at: string | null; tls_status: string }>(tx, sql`select * from custom_domain`));
    return d ? this.presentDomain(d) : null;
  }

  async setDomain(ctx: RequestContext, domain: string) {
    const d = domain.trim().toLowerCase();
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) throw badRequest('Invalid domain', [{ field: 'domain', message: 'Invalid domain' }]);
    const token = randomBytes(16).toString('hex');
    return this.db.withTenantTx(ctx, async (tx) => {
      const taken = await row(tx, sql`select 1 as x from custom_domain where domain = ${d} and tenant_id <> ${ctx.tenantId}`);
      if (taken) throw conflict('That domain is already in use');
      const r = await row<{ domain: string; verification_token: string; verified_at: string | null; tls_status: string }>(
        tx,
        sql`insert into custom_domain (tenant_id, domain, verification_token) values (${ctx.tenantId}, ${d}, ${token})
          on conflict (tenant_id) do update set domain = excluded.domain, verification_token = excluded.verification_token, verified_at = null, tls_status = 'pending' returning *`,
      );
      return this.presentDomain(r!);
    });
  }

  /** Checks the TXT record. TLS issuance is a stub: a verified domain is marked `pending` until an operator/ACME job runs. */
  async verifyDomain(ctx: RequestContext, resolveTxt: (name: string) => Promise<string[][]> = (n) => dns.resolveTxt(n)) {
    const d = await this.db.withTenantTx(ctx, (tx) => row<{ domain: string; verification_token: string }>(tx, sql`select domain, verification_token from custom_domain`));
    if (!d) throw notFound('Custom domain');
    const records = await resolveTxt(`_kasuwa-verify.${d.domain}`).catch(() => [] as string[][]);
    const ok = records.some((r) => r.join('') === d.verification_token);
    if (!ok) throw badRequest('We could not find the TXT record yet. DNS changes can take a while; try again shortly.');
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update custom_domain set verified_at = now() where tenant_id = ${ctx.tenantId}`));
    return this.getDomain(ctx);
  }

  async removeDomain(ctx: RequestContext): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from custom_domain where tenant_id = ${ctx.tenantId}`));
  }

  private presentDomain(d: { domain: string; verification_token: string; verified_at: string | null; tls_status: string }) {
    return {
      domain: d.domain,
      verified: !!d.verified_at,
      tlsStatus: d.tls_status,
      dns: [
        { type: 'TXT', name: `_kasuwa-verify.${d.domain}`, value: d.verification_token, purpose: 'Proves you own the domain' },
        { type: 'CNAME', name: d.domain, value: process.env.CUSTOM_DOMAIN_TARGET ?? 'cname.kasuwa.app', purpose: 'Points traffic to Kasuwa' },
      ],
    };
  }
}
