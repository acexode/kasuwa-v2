import { isReservedSlug } from './reserved-slugs';
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BUSINESS_KINDS, uuidv7 } from '@kasuwa/shared';
import { APP_CONFIG, AppConfig } from '../config/config';
import { row, Tx } from '../db/db.service';
import { conflict, badRequest } from '../http/problem';
import { MetadataService } from '../metadata/metadata.service';
import { PermissionService } from '../permissions/permission.service';
import { RecordsService } from '../records/records.service';
import { RequestContext, systemContext } from '../request-context/request-context';
import { seedMenuForKind } from './nav-seed';

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export const CreateTenantSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().regex(SLUG_RE, 'Use 3-40 lowercase letters, digits or hyphens').optional(),
  region: z.enum(['za', 'ng', 'ke']).default('za'),
  defaultLocale: z.string().min(2).max(10).default('en'),
  defaultCurrency: z.string().regex(/^[A-Z]{3}$/).default('NGN'),
  defaultTimeZone: z.string().min(1).max(64).default('Africa/Lagos'),
  /** Shapes the starting sidebar order. Optional so API callers that do not care keep an empty menu. */
  businessKind: z.enum(BUSINESS_KINDS).optional(),
});
export type CreateTenantInput = z.input<typeof CreateTenantSchema>;

export function slugify(name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  return base.length >= 3 ? base : `${base || 'org'}-team`.slice(0, 30);
}

export type ProvisionedTenant = { tenantId: string; slug: string; memberId: string; programmeId: string; adminRoleId: string; memberRoleId: string };

@Injectable()
export class ProvisioningService {
  constructor(
    private readonly metadata: MetadataService,
    private readonly permissions: PermissionService,
    private readonly records: RecordsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Creates a tenant with its default business unit and programme, the Admin and Member roles, the standard-object
   * metadata, and makes `userId` the first Admin. Runs inside the caller's transaction: open it with
   * `withTenantTx(provisioningContext(tenantId, userId), ...)`.
   */
  async createTenant(tx: Tx, tenantId: string, userId: string, raw: CreateTenantInput): Promise<ProvisionedTenant> {
    const parsed = CreateTenantSchema.safeParse(raw);
    if (!parsed.success) throw badRequest('Invalid tenant', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const input = parsed.data;

    let slug = input.slug ?? slugify(input.name);
    if (input.slug && isReservedSlug(slug)) throw conflict('That tenant URL is reserved', [{ field: 'slug', message: 'Reserved' }]);
    const taken = async (s: string) => isReservedSlug(s) || !!(await row(tx, sql`select 1 from tenant where slug = ${s}`));
    if (await taken(slug)) {
      if (input.slug) throw conflict('That tenant URL is already taken', [{ field: 'slug', message: 'Already taken' }]);
      slug = `${slug.slice(0, 31)}-${randomBytes(3).toString('hex')}`;
    }

    await tx.execute(sql`insert into tenant (id, slug, name, region, default_locale, default_currency, default_time_zone, settings)
      values (${tenantId}, ${slug}, ${input.name}, ${input.region}, ${input.defaultLocale}, ${input.defaultCurrency}, ${input.defaultTimeZone},
        ${JSON.stringify({ trashRetentionDays: 14, ...(input.businessKind ? { businessKind: input.businessKind } : {}) })}::jsonb)`);

    const buId = uuidv7();
    const programmeId = uuidv7();
    await tx.execute(sql`insert into business_unit (id, tenant_id, name, is_default) values (${buId}, ${tenantId}, ${input.name}, true)`);
    await tx.execute(sql`insert into programme (id, tenant_id, business_unit_id, name, slug, is_default)
      values (${programmeId}, ${tenantId}, ${buId}, 'Default', 'default', true)`);

    const memberId = uuidv7();
    await tx.execute(sql`insert into tenant_member (id, tenant_id, user_id, status) values (${memberId}, ${tenantId}, ${userId}, 'active')`);
    await tx.execute(sql`insert into programme_member (tenant_id, programme_id, user_id) values (${tenantId}, ${programmeId}, ${userId})`);

    const { adminRoleId, memberRoleId } = await this.permissions.seedDefaultRoles(tx, tenantId);
    await this.permissions.assignRole(tx, tenantId, adminRoleId, 'member', memberId);
    await this.metadata.syncStandardObjects(tx, tenantId);
    if (input.businessKind) await seedMenuForKind(tx, tenantId, input.businessKind);

    if (this.config.SEED_DEMO) await this.seedDemo(tx, tenantId, userId, memberId, programmeId);
    return { tenantId, slug, memberId, programmeId, adminRoleId, memberRoleId };
  }

  /** Context used while provisioning: full access inside the new tenant (seeded rows are created by 'System'). */
  provisioningContext(tenantId: string, userId: string): RequestContext {
    return { ...systemContext(tenantId), userId };
  }

  private async seedDemo(tx: Tx, tenantId: string, userId: string, memberId: string, programmeId: string): Promise<void> {
    const ctx: RequestContext = { ...this.provisioningContext(tenantId, userId), memberId, programmeIds: '*' };
    const acme = await this.records.create(tx, ctx, 'company', { name: 'Acme Logistics', domainName: { primaryLinkUrl: 'https://acme.example', secondaryLinks: [] }, employees: 120, programmeId });
    const kano = await this.records.create(tx, ctx, 'company', { name: 'Kano Fresh Foods', employees: 45, programmeId });
    const ada = await this.records.create(tx, ctx, 'person', {
      name: { firstName: 'Ada', lastName: 'Okafor' }, emails: { primaryEmail: 'ada@acme.example', additionalEmails: [] }, jobTitle: 'Head of Operations', companyId: acme.id, programmeId,
    });
    await this.records.create(tx, ctx, 'person', { name: { firstName: 'Musa', lastName: 'Bello' }, city: 'Kano', companyId: kano.id, programmeId });
    await this.records.create(tx, ctx, 'opportunity', {
      name: 'Acme fleet tracking rollout', amount: { amountMinor: '250000000', currencyCode: 'NGN' }, stage: 'PROPOSAL', companyId: acme.id, pointOfContactId: ada.id, programmeId,
    });
    const note = await this.records.create(tx, ctx, 'note', { title: 'Intro call', programmeId });
    await this.records.create(tx, ctx, 'noteTarget', { noteId: note.id, targetObject: 'person', targetId: ada.id, programmeId });
  }
}
