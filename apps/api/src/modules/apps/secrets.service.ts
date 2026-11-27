import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { EncryptionService } from '../../core/crypto/encryption.service';

/** Standalone AES-256-GCM box (same envelope as core's `EncryptionService`); kept for unit tests and tooling without a container. */
export class AppSecrets {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    this.key = Buffer.from(base64Key, 'base64');
    if (this.key.length !== 32) throw new Error('ENCRYPTION_KEY must decode to 32 bytes');
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
  }

  decrypt(blob: string): string {
    const [v, iv, tag, enc] = blob.split('.');
    if (v !== 'v1' || !iv || !tag || enc === undefined) throw new Error('Unrecognised secret format');
    const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  }
}

/**
 * App variables and server variables are encrypted by core's `EncryptionService` (one key, one envelope, one place to rotate).
 * The envelope `v1.<iv>.<tag>.<ciphertext>` is byte-compatible with what `AppSecrets` wrote, so existing rows still decrypt.
 */
@Injectable()
export class AppSecretsService {
  constructor(private readonly crypto: EncryptionService) {}

  encrypt(plain: string): string {
    return this.crypto.encrypt(plain);
  }

  decrypt(blob: string): string {
    // An empty secret encrypts to an empty ciphertext segment, which the core envelope parser rejects.
    if (/^v1.[^.]+.[^.]+.$/.test(blob)) return '';
    return this.crypto.decrypt(blob);
  }
}
