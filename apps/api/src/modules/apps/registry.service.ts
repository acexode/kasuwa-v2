import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { parseAppManifest, stableManifestStringify, type AppManifest } from '@kasuwa/shared';
import { DbService, row, rows } from '../../core/db/db.service';
import { AppsError } from './errors';

export type SourceType = 'npm' | 'tarball' | 'local' | 'bundled';

export type Registration = {
  id: string; universalId: string; slug: string; name: string; description: string; sourceType: SourceType; sourceRef: string | null;
  latestVersion: string | null; ownerTenantId: string | null; isPublic: boolean; isFeatured: boolean;
};

type RegRow = {
  id: string; universal_id: string; slug: string; name: string; description: string; source_type: SourceType; source_ref: string | null;
  latest_version: string | null; owner_tenant_id: string | null; is_public: boolean; is_featured: boolean;
};
const toReg = (r: RegRow): Registration => ({
  id: r.id, universalId: r.universal_id, slug: r.slug, name: r.name, description: r.description, sourceType: r.source_type, sourceRef: r.source_ref,
  latestVersion: r.latest_version, ownerTenantId: r.owner_tenant_id, isPublic: r.is_public, isFeatured: r.is_featured,
});

export const manifestHash = (m: AppManifest): string => createHash('sha256').update(stableManifestStringify(m)).digest('hex');

const cmpSemver = (a: string, b: string): number => {
  const pa = a.split(/[-+]/)[0]!.split('.').map(Number);
  const pb = b.split(/[-+]/)[0]!.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  // A release outranks its own prerelease.
  return Number(!a.includes('-')) - Number(!b.includes('-'));
};

/** App registrations and their immutable versions. Global (not tenant-scoped); developer apps record an owner tenant. */
@Injectable()
export class RegistryService {
  constructor(private readonly db: DbService) {}

  /** Publishes a manifest version. Same version with the same content is a no-op; different content is rejected. */
  async publishVersion(input: { manifest: unknown; sourceType: SourceType; sourceRef?: string; ownerTenantId?: string | null; isPublic?: boolean; isFeatured?: boolean }): Promise<{ registration: Registration; created: boolean }> {
    const manifest = parseAppManifest(input.manifest);
    const hash = manifestHash(manifest);
    return this.db.withGlobalTx(async (tx) => {
      let reg = await row<RegRow>(tx, sql`select * from app_registration where universal_id = ${manifest.universalId} for update`);
      if (!reg) {
        const slugOwner = await row<RegRow>(tx, sql`select * from app_registration where slug = ${manifest.slug}`);
        if (slugOwner) throw new AppsError('slug_taken', `The slug "${manifest.slug}" belongs to a different app`, 409);
        reg = (await row<RegRow>(tx, sql`insert into app_registration (universal_id, slug, name, description, source_type, source_ref, owner_tenant_id, is_public, is_featured)
          values (${manifest.universalId}, ${manifest.slug}, ${manifest.name}, ${manifest.description}, ${input.sourceType}, ${input.sourceRef ?? null}, ${input.ownerTenantId ?? null}, ${input.isPublic ?? false}, ${input.isFeatured ?? false}) returning *`))!;
      } else {
        if (reg.owner_tenant_id && input.ownerTenantId !== undefined && reg.owner_tenant_id !== input.ownerTenantId) throw new AppsError('not_owner', 'This app is registered by another developer', 403);
        if (reg.slug !== manifest.slug) throw new AppsError('slug_changed', 'An app cannot change its slug', 409);
      }
      const existing = await row<{ manifest_hash: string }>(tx, sql`select manifest_hash from app_version where registration_id = ${reg.id} and version = ${manifest.version}`);
      if (existing) {
        if (existing.manifest_hash !== hash) throw new AppsError('version_exists', `Version ${manifest.version} is already published with different content; bump the version`, 409);
        return { registration: toReg(reg), created: false };
      }
      await tx.execute(sql`insert into app_version (registration_id, version, manifest, manifest_hash) values (${reg.id}, ${manifest.version}, ${JSON.stringify(manifest)}::jsonb, ${hash})`);
      const latest = reg.latest_version && cmpSemver(reg.latest_version, manifest.version) > 0 ? reg.latest_version : manifest.version;
      reg = (await row<RegRow>(tx, sql`update app_registration set name = ${manifest.name}, description = ${manifest.description}, latest_version = ${latest},
        is_public = ${input.isPublic ?? reg.is_public}, is_featured = ${input.isFeatured ?? reg.is_featured}, updated_at = now() where id = ${reg.id} returning *`))!;
      return { registration: toReg(reg), created: true };
    });
  }

  async getBySlug(slug: string): Promise<Registration | null> {
    const r = await this.db.withGlobalTx((tx) => row<RegRow>(tx, sql`select * from app_registration where slug = ${slug}`));
    return r ? toReg(r) : null;
  }

  async getById(id: string): Promise<Registration | null> {
    const r = await this.db.withGlobalTx((tx) => row<RegRow>(tx, sql`select * from app_registration where id = ${id}`));
    return r ? toReg(r) : null;
  }

  async getManifest(registrationId: string, version?: string): Promise<{ version: string; manifest: AppManifest }> {
    const r = await this.db.withGlobalTx((tx) => row<{ version: string; manifest: AppManifest }>(tx,
      version
        ? sql`select version, manifest from app_version where registration_id = ${registrationId} and version = ${version}`
        : sql`select v.version, v.manifest from app_version v join app_registration r on r.id = v.registration_id where r.id = ${registrationId} and v.version = r.latest_version`));
    if (!r) throw new AppsError('version_not_found', version ? `Version ${version} not found` : 'App has no published version', 404);
    return r;
  }

  async listVersions(registrationId: string): Promise<{ version: string; createdAt: string }[]> {
    const r = await this.db.withGlobalTx((tx) => rows<{ version: string; created_at: string }>(tx, sql`select version, created_at from app_version where registration_id = ${registrationId} order by created_at desc`));
    return r.map((x) => ({ version: x.version, createdAt: x.created_at }));
  }

  /** Registrations a tenant's developers own. */
  async listOwned(tenantId: string): Promise<Registration[]> {
    const r = await this.db.withGlobalTx((tx) => rows<RegRow>(tx, sql`select * from app_registration where owner_tenant_id = ${tenantId} order by created_at desc`));
    return r.map(toReg);
  }

  async setListing(registrationId: string, flags: { isPublic?: boolean; isFeatured?: boolean }): Promise<void> {
    await this.db.withGlobalTx((tx) => tx.execute(sql`update app_registration set is_public = coalesce(${flags.isPublic ?? null}, is_public), is_featured = coalesce(${flags.isFeatured ?? null}, is_featured), updated_at = now() where id = ${registrationId}`));
  }

  /** Visible to a tenant if public, bundled, or owned by it. */
  canUse(reg: Registration, tenantId: string): boolean {
    return reg.isPublic || reg.sourceType === 'bundled' || reg.ownerTenantId === tenantId;
  }
}
