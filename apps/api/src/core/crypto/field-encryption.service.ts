import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FieldType } from '@kasuwa/shared';
import { row, rows, type Tx } from '../db/db.service';
import { EncryptionService } from './encryption.service';

/** Field types an admin may mark as encrypted. */
export const ENCRYPTABLE_TYPES: readonly FieldType[] = ['TEXT', 'EMAILS', 'PHONES'];

/** Stored form: `kenc1.<iv>.<tag>.<ciphertext>` (base64url) in the field's own column (text or jsonb string). */
export const FIELD_CIPHER_PREFIX = 'kenc1.';

export const isCiphertext = (v: unknown): v is string => typeof v === 'string' && v.startsWith(FIELD_CIPHER_PREFIX);

type FieldLike = { type: FieldType; settings?: Record<string, unknown> | null };
export const isEncryptedField = (f: FieldLike): boolean => f.settings?.encrypted === true && ENCRYPTABLE_TYPES.includes(f.type);

/** Normalised probe strings a value contributes to the blind index (equality search only). */
export function blindTerms(type: FieldType, value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (type === 'TEXT') return typeof value === 'string' && value.trim() ? [value.trim()] : [];
  if (type === 'EMAILS') {
    const v = value as { primaryEmail?: string | null; additionalEmails?: string[] };
    return [v.primaryEmail, ...(v.additionalEmails ?? [])].filter((e): e is string => !!e && !!e.trim()).map((e) => e.trim().toLowerCase());
  }
  if (type === 'PHONES') {
    const v = value as {
      primaryPhoneNumber?: string | null; primaryPhoneCallingCode?: string | null;
      additionalPhones?: { number: string; callingCode?: string | null }[];
    };
    const digits = (n: string): string => n.replace(/\D/g, '');
    const out = new Set<string>();
    const add = (num?: string | null, calling?: string | null): void => {
      if (!num || !digits(num)) return;
      out.add(digits(num).replace(/^0+/, ''));
      if (calling) out.add(digits(calling) + digits(num).replace(/^0+/, ''));
    };
    add(v.primaryPhoneNumber, v.primaryPhoneCallingCode);
    for (const p of v.additionalPhones ?? []) add(p.number, p.callingCode);
    return [...out];
  }
  return [];
}

/**
 * Field-level encryption (AES-256-GCM). Each tenant has a random 256-bit data key, stored wrapped by the master
 * key (`ENCRYPTION_KEY`, via `EncryptionService`). The ciphertext is bound to `tenant/object.field` as additional
 * authenticated data, so a value cannot be moved to another field or tenant. Equality search uses an HMAC blind
 * index under a key derived from the data key.
 */
@Injectable()
export class FieldEncryptionService {
  /** Unwrapped keys are memoised per transaction only: a rolled-back first-use insert must never leave a stale key. */
  private readonly perTx = new WeakMap<Tx, Map<string, Buffer>>();

  constructor(private readonly master: EncryptionService) {}

  async dataKey(tx: Tx, tenantId: string): Promise<Buffer> {
    let memo = this.perTx.get(tx);
    if (!memo) this.perTx.set(tx, (memo = new Map()));
    const hit = memo.get(tenantId);
    if (hit) return hit;
    let r = await row<{ wrapped_key: string }>(tx, sql`select wrapped_key from tenant_data_key where tenant_id = ${tenantId}`);
    if (!r) {
      const fresh = randomBytes(32);
      await tx.execute(sql`insert into tenant_data_key (tenant_id, wrapped_key) values (${tenantId}, ${this.master.encrypt(fresh.toString('base64'))}) on conflict do nothing`);
      r = await row<{ wrapped_key: string }>(tx, sql`select wrapped_key from tenant_data_key where tenant_id = ${tenantId}`);
    }
    const key = Buffer.from(this.master.decrypt(r!.wrapped_key), 'base64');
    memo.set(tenantId, key);
    return key;
  }

  private aad(tenantId: string, object: string, field: string): Buffer {
    return Buffer.from(`${tenantId}/${object}.${field}`);
  }

  async encryptValue(tx: Tx, tenantId: string, object: string, field: string, value: unknown): Promise<string> {
    const key = await this.dataKey(tx, tenantId);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(this.aad(tenantId, object, field));
    const ct = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return [FIELD_CIPHER_PREFIX.slice(0, -1), iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
  }

  async decryptValue(tx: Tx, tenantId: string, object: string, field: string, stored: string): Promise<unknown> {
    const [, iv, tag, ct] = stored.split('.');
    if (!iv || !tag || !ct) throw new Error('Malformed field ciphertext');
    const key = await this.dataKey(tx, tenantId);
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAAD(this.aad(tenantId, object, field));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    const pt = Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
    return JSON.parse(pt) as unknown;
  }

  /** Decrypts when `stored` is a field ciphertext; any other value is returned unchanged (data from before encryption). */
  async reveal(tx: Tx, tenantId: string, object: string, field: string, stored: unknown): Promise<unknown> {
    return isCiphertext(stored) ? this.decryptValue(tx, tenantId, object, field, stored) : stored;
  }

  async blindHash(tx: Tx, tenantId: string, object: string, field: string, term: string): Promise<string> {
    const base = await this.dataKey(tx, tenantId);
    const key = Buffer.from(hkdfSync('sha256', base, Buffer.alloc(0), 'kasuwa-blind-index', 32));
    return createHmac('sha256', key).update(`${object}.${field}:${term}`).digest('hex');
  }

  /** Replaces the blind index rows of one record field (empty `terms` clears them). */
  async setIndex(tx: Tx, tenantId: string, object: string, field: string, recordId: string, type: FieldType, value: unknown): Promise<void> {
    await tx.execute(sql`delete from encrypted_field_index where tenant_id = ${tenantId} and object = ${object} and field = ${field} and record_id = ${recordId}`);
    const terms = blindTerms(type, value);
    for (const t of new Set(terms)) {
      const h = await this.blindHash(tx, tenantId, object, field, t);
      await tx.execute(sql`insert into encrypted_field_index (tenant_id, object, field, record_id, hmac) values (${tenantId}, ${object}, ${field}, ${recordId}, ${h})`);
    }
  }

  async clearRecord(tx: Tx, tenantId: string, object: string, recordId: string): Promise<void> {
    await tx.execute(sql`delete from encrypted_field_index where tenant_id = ${tenantId} and object = ${object} and record_id = ${recordId}`);
  }

  async clearField(tx: Tx, tenantId: string, object: string, field: string): Promise<void> {
    await tx.execute(sql`delete from encrypted_field_index where tenant_id = ${tenantId} and object = ${object} and field = ${field}`);
  }

  /** Record ids whose indexed terms match any probe (already-normalised through `blindTerms`). */
  async lookup(tx: Tx, tenantId: string, object: string, field: string, probes: string[]): Promise<string[]> {
    if (!probes.length) return [];
    const hashes = await Promise.all(probes.map((p) => this.blindHash(tx, tenantId, object, field, p)));
    const r = await rows<{ record_id: string }>(
      tx,
      sql`select distinct record_id from encrypted_field_index where tenant_id = ${tenantId} and object = ${object} and field = ${field} and hmac in (${sql.join(hashes.map((h) => sql`${h}`), sql`, `)})`,
    );
    return r.map((x) => x.record_id);
  }
}
