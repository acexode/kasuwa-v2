import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { parseAppManifest, summarizeRequestedPermissions, type AppManifest } from '@kasuwa/shared/app-manifest';
import { DbService, row, rows } from '../../../core/db/db.service';
import { RegistryService } from '../registry.service';
import { AppsError } from '../errors';
import { isSafeEntry, readTarEntry } from './tarball';

export const NPM_KEYWORD = 'kasuwa-app';
export const MANIFEST_FILE = 'kasuwa.manifest.json';

export type Listing = {
  slug: string; name: string; description: string; source: 'npm' | 'bundled'; version: string | null; author: string | null;
  icon: string | null; category: string | null; homepage: string | null; isFeatured: boolean; billing: unknown;
};

type ListingRow = { slug: string; name: string; description: string; source: 'npm' | 'bundled'; version: string | null; author: string | null; icon: string | null; category: string | null; homepage: string | null; is_featured: boolean; billing: unknown };
const toListing = (r: ListingRow): Listing => ({ slug: r.slug, name: r.name, description: r.description, source: r.source, version: r.version, author: r.author, icon: r.icon, category: r.category, homepage: r.homepage, isFeatured: r.is_featured, billing: r.billing });

type NpmSearchResponse = { objects: { package: { name: string; version: string; description?: string; keywords?: string[]; author?: { name?: string }; links?: { homepage?: string; npm?: string } } }[] };
type NpmVersionDoc = { dist?: { tarball?: string; integrity?: string; shasum?: string } };

@Injectable()
export class MarketplaceService {
  private readonly log = new Logger('Marketplace');
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl: typeof fetch = (...a) => fetch(...a);
  registryUrl = process.env.NPM_REGISTRY_URL ?? 'https://registry.npmjs.org';

  constructor(private readonly db: DbService, private readonly registry: RegistryService) {}

  // ---- catalogue sync ----

  /** Registers bundled apps (built `manifest.json` files under `dir/<app>/dist/`) as public, installable apps. */
  async syncBundled(dir: string, opts: { featured?: string[] } = {}): Promise<string[]> {
    if (!existsSync(dir)) return [];
    const slugs: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name, 'dist', 'manifest.json');
      if (!entry.isDirectory() || !existsSync(file)) continue;
      try {
        const manifest = parseAppManifest(JSON.parse(readFileSync(file, 'utf8')));
        const featured = opts.featured?.includes(manifest.slug) ?? false;
        const { registration } = await this.registry.publishVersion({ manifest, sourceType: 'bundled', sourceRef: entry.name, isPublic: true, isFeatured: featured });
        await this.upsertListing(manifest, 'bundled', registration.id, featured);
        slugs.push(manifest.slug);
      } catch (e) {
        this.log.warn(`bundled app ${entry.name} skipped: ${(e as Error).message}`);
      }
    }
    return slugs;
  }

  /** Searches npm for packages with the `kasuwa-app` keyword and lists them (installing fetches the manifest from the tarball). */
  async syncNpm(): Promise<number> {
    const url = `${this.registryUrl}/-/v1/search?text=${encodeURIComponent(`keywords:${NPM_KEYWORD}`)}&size=250`;
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new AppsError('npm_unavailable', `npm search failed (${res.status})`, 502);
    const body = (await res.json()) as NpmSearchResponse;
    let n = 0;
    for (const { package: p } of body.objects ?? []) {
      if (!p.keywords?.includes(NPM_KEYWORD)) continue;
      const slug = p.name.replace(/^@/, '').replace(/[^a-z0-9-]+/gi, '-').toLowerCase().replace(/^-+|-+$/g, '');
      if (!/^[a-z][a-z0-9-]{1,62}$/.test(slug)) continue;
      // Never let an npm listing shadow a bundled one.
      const bundled = await this.db.withGlobalTx((tx) => row(tx, sql`select 1 from marketplace_listing where slug = ${slug} and source = 'bundled'`));
      if (bundled) continue;
      await this.db.withGlobalTx((tx) => tx.execute(sql`insert into marketplace_listing (slug, name, description, source, version, author, homepage, registration_id, synced_at)
        values (${slug}, ${p.name}, ${p.description ?? ''}, 'npm', ${p.version}, ${p.author?.name ?? null}, ${p.links?.homepage ?? p.links?.npm ?? null}, null, now())
        on conflict (slug) do update set name = excluded.name, description = excluded.description, version = excluded.version, author = excluded.author, homepage = excluded.homepage, synced_at = now()`));
      n++;
    }
    return n;
  }

  private async upsertListing(m: AppManifest, source: 'npm' | 'bundled', registrationId: string, featured: boolean): Promise<void> {
    await this.db.withGlobalTx((tx) => tx.execute(sql`insert into marketplace_listing (slug, name, description, source, version, author, icon, category, homepage, is_featured, billing, registration_id, synced_at)
      values (${m.slug}, ${m.name}, ${m.description}, ${source}, ${m.version}, ${m.author ?? null}, ${m.icon ?? null}, ${m.category ?? null}, ${m.homepage ?? null}, ${featured}, ${JSON.stringify(m.billing)}::jsonb, ${registrationId}, now())
      on conflict (slug) do update set name = excluded.name, description = excluded.description, source = excluded.source, version = excluded.version, author = excluded.author, icon = excluded.icon,
        category = excluded.category, homepage = excluded.homepage, is_featured = excluded.is_featured, billing = excluded.billing, registration_id = excluded.registration_id, synced_at = now()`));
  }

  /** Downloads an npm package (or tarball URL), verifies its integrity and registers its manifest as a version. */
  async importFromNpm(packageName: string, version = 'latest', owner?: { tenantId: string; isPublic?: boolean }): Promise<{ slug: string; version: string }> {
    if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(packageName)) throw new AppsError('invalid_package', 'Invalid npm package name', 422);
    const metaRes = await this.fetchImpl(`${this.registryUrl}/${packageName.replace('/', '%2F')}/${encodeURIComponent(version)}`, { signal: AbortSignal.timeout(15_000) });
    if (!metaRes.ok) throw new AppsError('npm_not_found', `${packageName}@${version} not found on npm`, 404);
    const meta = (await metaRes.json()) as NpmVersionDoc;
    if (!meta.dist?.tarball) throw new AppsError('npm_no_tarball', 'Package has no tarball', 502);
    return this.importTarball(meta.dist.tarball, { integrity: meta.dist.integrity, shasum: meta.dist.shasum, sourceType: 'npm', sourceRef: `${packageName}@${version}`, owner });
  }

  async importTarball(url: string, opts: { integrity?: string; shasum?: string; sourceType: 'npm' | 'tarball'; sourceRef?: string; owner?: { tenantId: string; isPublic?: boolean } }): Promise<{ slug: string; version: string }> {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && process.env.NODE_ENV !== 'production')) throw new AppsError('invalid_url', 'Tarball URLs must use https', 422);
    const res = await this.fetchImpl(u, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new AppsError('download_failed', `Download failed (${res.status})`, 502);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 20_000_000) throw new AppsError('too_large', 'Package is larger than 20MB', 413);
    if (opts.integrity?.startsWith('sha512-')) {
      const sum = `sha512-${createHash('sha512').update(buf).digest('base64')}`;
      if (sum !== opts.integrity) throw new AppsError('integrity_failed', 'Package integrity check failed', 422);
    } else if (opts.shasum && createHash('sha1').update(buf).digest('hex') !== opts.shasum) throw new AppsError('integrity_failed', 'Package integrity check failed', 422);
    const entry = readTarEntry(buf, (n) => isSafeEntry(n) && n.replace(/^[^/]+\//, '') === MANIFEST_FILE);
    if (!entry) throw new AppsError('no_manifest', `Package does not contain ${MANIFEST_FILE}`, 422);
    const manifest = parseAppManifest(JSON.parse(entry.data.toString('utf8')));
    const { registration } = await this.registry.publishVersion({ manifest, sourceType: opts.sourceType, sourceRef: opts.sourceRef ?? url, ownerTenantId: opts.owner?.tenantId, isPublic: opts.owner?.isPublic ?? opts.sourceType === 'npm' });
    if (registration.isPublic) await this.upsertListing(manifest, 'npm', registration.id, registration.isFeatured);
    return { slug: manifest.slug, version: manifest.version };
  }

  // ---- public reads ----

  async list(opts: { q?: string; category?: string; featured?: boolean } = {}): Promise<Listing[]> {
    const q = opts.q ? `%${opts.q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const r = await this.db.withGlobalTx((tx) => rows<ListingRow>(tx, sql`select * from marketplace_listing
      where (${q}::text is null or name ilike ${q} or description ilike ${q} or slug ilike ${q})
        and (${opts.category ?? null}::text is null or category = ${opts.category ?? null})
        and (${opts.featured ?? null}::boolean is null or is_featured = ${opts.featured ?? null})
      order by is_featured desc, name limit 200`));
    return r.map(toListing);
  }

  async detail(slug: string) {
    const listing = await this.db.withGlobalTx((tx) => row<ListingRow & { registration_id: string | null }>(tx, sql`select * from marketplace_listing where slug = ${slug}`));
    if (!listing) throw new AppsError('app_not_found', `App "${slug}" not found`, 404);
    let permissions = null;
    let manifestSummary = null;
    if (listing.registration_id) {
      const { manifest } = await this.registry.getManifest(listing.registration_id);
      permissions = summarizeRequestedPermissions(manifest);
      manifestSummary = {
        objects: manifest.objects.map((o) => o.labelPlural), functions: manifest.logicFunctions.map((f) => f.name),
        frontComponents: manifest.frontComponents.length, variables: manifest.variables.map((v) => ({ key: v.key, isSecret: v.isSecret, isRequired: v.isRequired })),
      };
    }
    return { ...toListing(listing), installable: Boolean(listing.registration_id), permissions, contents: manifestSummary };
  }

  async setFeatured(slug: string, featured: boolean): Promise<void> {
    await this.db.withGlobalTx(async (tx) => {
      await tx.execute(sql`update marketplace_listing set is_featured = ${featured} where slug = ${slug}`);
      await tx.execute(sql`update app_registration set is_featured = ${featured} where slug = ${slug}`);
    });
  }
}
