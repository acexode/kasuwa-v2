import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts connected-account tokens and DKIM keys at rest. Same envelope as the platform
 * EncryptionService (`v1.<iv>.<tag>.<ct>`), so S0's service can be swapped in behind this interface.
 */
export type SecretBox = {
  encrypt(plaintext: string): string;
  decrypt(payload: string): string;
};

export const SECRET_BOX = Symbol('SECRET_BOX');

export function createSecretBox(keyBase64: string): SecretBox {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return {
    encrypt(plaintext) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
    },
    decrypt(payload) {
      const [v, iv, tag, ct] = payload.split('.');
      if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unsupported ciphertext format');
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
    },
  };
}
