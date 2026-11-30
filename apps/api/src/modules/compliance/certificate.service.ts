import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, toIso, type Tx } from '../../core/db/db.service';
import { APP_CONFIG, type AppConfig } from '../../core/config/config';
import type { RequestContext } from '../../core/request-context/request-context';
import { DbService } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';

export type CertificateKind = 'retention_purge' | 'dsar_erasure';

/** Stable JSON: keys sorted, so the hash does not depend on property order. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

export type Certificate = {
  id: string; kind: CertificateKind; subject: string; body: Record<string, unknown>; hash: string; signature: string; createdAt: string;
};

/**
 * Purge and erasure certificates: the body is hashed (SHA-256) and the hash is signed with HMAC-SHA-256 under a key
 * derived from the master key, so a certificate can be verified later but not forged without the key.
 */
@Injectable()
export class CertificateService {
  private readonly key: Buffer;

  constructor(
    private readonly dbs: DbService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.key = Buffer.from(hkdfSync('sha256', Buffer.from(config.ENCRYPTION_KEY, 'base64'), Buffer.alloc(0), 'kasuwa-certificate-signing', 32));
  }

  sign(hash: string): string {
    return createHmac('sha256', this.key).update(hash).digest('hex');
  }

  async issue(tx: Tx, ctx: RequestContext, kind: CertificateKind, subject: string, body: Record<string, unknown>): Promise<Certificate> {
    const full = { ...body, issuedAt: new Date().toISOString(), tenantId: ctx.tenantId, kind, subject };
    const hash = createHash('sha256').update(canonicalJson(full)).digest('hex');
    const signature = this.sign(hash);
    const r = await row<{ id: string; created_at: string }>(
      tx,
      sql`insert into purge_certificate (tenant_id, kind, subject, body, hash, signature) values (${ctx.tenantId}, ${kind}, ${subject}, ${JSON.stringify(full)}::jsonb, ${hash}, ${signature}) returning id, created_at`,
    );
    return { id: r!.id, kind, subject, body: full, hash, signature, createdAt: toIso(r!.created_at) };
  }

  private toCert(r: { id: string; kind: CertificateKind; subject: string; body: Record<string, unknown>; hash: string; signature: string; created_at: string }): Certificate {
    return { id: r.id, kind: r.kind, subject: r.subject, body: r.body, hash: r.hash, signature: r.signature, createdAt: toIso(r.created_at) };
  }

  async get(ctx: RequestContext, id: string): Promise<Certificate & { valid: boolean }> {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      row<Parameters<CertificateService['toCert']>[0]>(tx, sql`select id, kind, subject, body, hash, signature, created_at from purge_certificate where id = ${id}`));
    if (!r) throw notFound('Certificate not found');
    return { ...this.toCert(r), valid: this.verify(r.body, r.hash, r.signature) };
  }

  verify(body: Record<string, unknown>, hash: string, signature: string): boolean {
    const recomputed = createHash('sha256').update(canonicalJson(body)).digest('hex');
    if (recomputed !== hash) return false;
    const expected = Buffer.from(this.sign(hash), 'hex');
    const given = Buffer.from(signature, 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  async list(ctx: RequestContext, kind?: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await rows<Parameters<CertificateService['toCert']>[0]>(
        tx, sql`select id, kind, subject, body, hash, signature, created_at from purge_certificate ${kind ? sql`where kind = ${kind}` : sql``} order by created_at desc limit 100`);
      return r.map((x) => this.toCert(x));
    });
  }
}
