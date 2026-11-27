import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../core/config/config';

/** AES-256-GCM. Format: `v1.<iv>.<tag>.<ciphertext>` (base64url). Used for app variables and server variables. */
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

@Injectable()
export class AppSecretsService extends AppSecrets {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super(config.ENCRYPTION_KEY);
  }
}
