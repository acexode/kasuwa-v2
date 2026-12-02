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
  private readonly perTx = new WeakMap<Tx, Map<string, { current: Buffer; previous?: Buffer }>>();

  constructor(private readonly master: EncryptionService) {}

  /** The current data key and, while a rotation is still re-encrypting values, the one before it. */
  private async keys(tx: Tx, tenantId: string): Promise<{ current: Buffer; previous?: Buffer }> {
    let memo = this.perTx.get(tx);
    if (!memo) this.perTx.set(tx, (memo = new Map()));
    const hit = memo.get(tenantId);
    if (hit) return hit;
    let r = await row<{ wrapped_key: string; previous_wrapped_key: string | null }>(tx, sql`select wrapped_key, previous_wrapped_key from tenant_data_key where tenant_id = ${tenantId}`);
    if (!r) {
      const fresh = randomBytes(32);
      await tx.execute(sql`insert into tenant_data_key (tenant_id, wrapped_key) values (${tenantId}, ${this.master.encrypt(fresh.toString('base64'))}) on conflict do nothing`);
      r = await row<{ wrapped_key: string; previous_wrapped_key: string | null }>(tx, sql`select wrapped_key, previous_wrapped_key from tenant_data_key where tenant_id = ${tenantId}`);
    }
    const out = {
      current: Buffer.from(this.master.decrypt(r!.wrapped_key), 'base64'),
      previous: r!.previous_wrapped_key ? Buffer.from(this.master.decrypt(r!.previous_wrapped_key), 'base64') : undefined,
    };
    memo.set(tenantId, out);
    return out;
  }

  async dataKey(tx: Tx, tenantId: string): Promise<Buffer> {
    return (await this.keys(tx, tenantId)).current;
  }

  /** Key rotation, step 1: a new data key becomes current; the old one stays readable until every value has moved. Returns the new version. */
  async startRotation(tx: Tx, tenantId: string): Promise<number> {
    await this.keys(tx, tenantId); // makes sure a key exists
    const fresh = this.master.encrypt(randomBytes(32).toString('base64'));
    const r = await row<{ key_version: number }>(tx, sql`update tenant_data_key set previous_wrapped_key = wrapped_key, wrapped_key = ${fresh}, key_version = key_version + 1, rotated_at = now() where tenant_id = ${tenantId} and previous_wrapped_key is null returning key_version`);
    if (!r) throw new Error('A rotation is still re-encrypting values');
    this.perTx.get(tx)?.delete(tenantId);
    return r.key_version;
  }

  /** Key rotation, last step: every value is under the current key, so the old one is forgotten. */
  async finishRotation(tx: Tx, tenantId: string): Promise<void> {
    await tx.execute(sql`update tenant_data_key set previous_wrapped_key = null where tenant_id = ${tenantId}`);
    this.perTx.get(tx)?.delete(tenantId);
  }

  private open(key: Buffer, aad: Buffer, stored: string): unknown {
    const [, iv, tag, ct] = stored.split('.');
    if (!iv || !tag || !ct) throw new Error('Malformed field ciphertext');
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAAD(aad);
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8')) as unknown;
  }

  /**
   * For a rotation: the value under the current key, or null when it already is. Anything that opens with neither key throws.
   * Returns the plaintext too so the blind index can be rebuilt with the new key.
   */
  async rekeyValue(tx: Tx, tenantId: string, object: string, field: string, stored: string): Promise<{ ciphertext: string; plain: unknown } | null> {
    const k = await this.keys(tx, tenantId);
    const aad = this.aad(tenantId, object, field);
    try {
      this.open(k.current, aad, stored);
      return null;
    } catch {
      if (!k.previous) throw new Error('Field value cannot be opened with the current key');
    }
    const plain = this.open(k.previous!, aad, stored);
    return { ciphertext: await this.encryptValue(tx, tenantId, object, field, plain), plain };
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
    const k = await this.keys(tx, tenantId);
    const aad = this.aad(tenantId, object, field);
    try {
      return this.open(k.current, aad, stored);
    } catch (e) {
      // Mid-rotation a value may still be under the previous key.
      if (!k.previous) throw e;
      return this.open(k.previous, aad, stored);
    }
  }

  /** Decrypts when `stored` is a field ciphertext; any other value is returned unchanged (data from before encryption). */
  async reveal(tx: Tx, tenantId: string, object: string, field: string, stored: unknown): Promise<unknown> {
    return isCiphertext(stored) ? this.decryptValue(tx, tenantId, object, field, stored) : stored;
  }

  private hmac(base: Buffer, object: string, field: string, term: string): string {
    const key = Buffer.from(hkdfSync('sha256', base, Buffer.alloc(0), 'kasuwa-blind-index', 32));
    return createHmac('sha256', key).update(`${object}.${field}:${term}`).digest('hex');
  }

  async blindHash(tx: Tx, tenantId: string, object: string, field: string, term: string): Promise<string> {
    return this.hmac(await this.dataKey(tx, tenantId), object, field, term);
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
    // Mid-rotation, records not yet moved are still indexed under the previous key.
    const k = await this.keys(tx, tenantId);
    const hashes = probes.flatMap((p) => [this.hmac(k.current, object, field, p), ...(k.previous ? [this.hmac(k.previous, object, field, p)] : [])]);
    const r = await rows<{ record_id: string }>(
      tx,
      sql`select distinct record_id from encrypted_field_index where tenant_id = ${tenantId} and object = ${object} and field = ${field} and hmac in (${sql.join(hashes.map((h) => sql`${h}`), sql`, `)})`,
    );
    return r.map((x) => x.record_id);
  }
}
