import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT, type JWK, type CryptoKey } from 'jose';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { APP_CONFIG, AppConfig } from '../config/config';
import { EncryptionService } from '../crypto/encryption.service';
import { DbService, row } from '../db/db.service';

export type AccessClaims = { userId: string; sessionId: string };

type Loaded = { kid: string; privateKey: CryptoKey; publicKey: CryptoKey };

/**
 * ES256 signing keys. The key pair is generated on first boot; the private JWK is stored encrypted
 * (AES-256-GCM, ENCRYPTION_KEY) in `signing_key`. Retired keys still verify until `retired_at` is cleared out (rotation: S1).
 */
@Injectable()
export class JwtKeysService implements OnModuleInit {
  private readonly log = new Logger(JwtKeysService.name);
  private active?: Loaded;
  private readonly verifyKeys = new Map<string, CryptoKey>();

  constructor(
    private readonly dbs: DbService,
    private readonly enc: EncryptionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureKey();
  }

  private async ensureKey(): Promise<void> {
    type KeyRow = { kid: string; public_jwk: JWK; private_jwk_enc: string };
    const pick = () => row<KeyRow>(this.dbs.ownerDb, sql`select kid, public_jwk, private_jwk_enc from signing_key where retired_at is null order by created_at desc limit 1`);
    let k = await pick();
    if (!k) {
      // Serialise first-boot generation across processes.
      await this.dbs.ownerDb.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(727276)`);
        const again = await row(tx, sql`select 1 from signing_key where retired_at is null`);
        if (again) return;
        const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
        const kid = randomUUID();
        const pub = { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' };
        const priv = { ...(await exportJWK(privateKey)), kid, alg: 'ES256' };
        await tx.execute(sql`insert into signing_key (kid, alg, public_jwk, private_jwk_enc) values (${kid}, 'ES256', ${JSON.stringify(pub)}::jsonb, ${this.enc.encrypt(JSON.stringify(priv))})`);
        this.log.log(`generated signing key ${kid}`);
      });
      k = await pick();
    }
    const priv = JSON.parse(this.enc.decrypt(k!.private_jwk_enc)) as JWK;
    this.active = {
      kid: k!.kid,
      privateKey: (await importJWK(priv, 'ES256')) as CryptoKey,
      publicKey: (await importJWK(k!.public_jwk, 'ES256')) as CryptoKey,
    };
    this.verifyKeys.set(k!.kid, this.active.publicKey);
  }

  async signAccessToken(claims: AccessClaims): Promise<string> {
    const key = this.active!;
    return new SignJWT({ sid: claims.sessionId })
      .setProtectedHeader({ alg: 'ES256', kid: key.kid })
      .setSubject(claims.userId)
      .setIssuer(this.config.JWT_ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${this.config.ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(key.privateKey);
  }

  /** Returns claims for a valid token, or null. Never throws on bad tokens. */
  async verifyAccessToken(token: string): Promise<AccessClaims | null> {
    try {
      const { payload } = await jwtVerify(
        token,
        async (header) => {
          const kid = header.kid ?? '';
          let key = this.verifyKeys.get(kid);
          if (!key) {
            const r = await row<{ public_jwk: JWK }>(this.dbs.ownerDb, sql`select public_jwk from signing_key where kid = ${kid}`);
            if (!r) throw new Error('unknown kid');
            key = (await importJWK(r.public_jwk, 'ES256')) as CryptoKey;
            this.verifyKeys.set(kid, key);
          }
          return key;
        },
        { issuer: this.config.JWT_ISSUER, algorithms: ['ES256'] },
      );
      if (!payload.sub || typeof payload.sid !== 'string') return null;
      return { userId: payload.sub, sessionId: payload.sid };
    } catch {
      return null;
    }
  }
}
