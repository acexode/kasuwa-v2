import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { DbService, row } from '../db/db.service';
import { AuthPrincipal, AuthStrategy, AuthStrategyRegistry } from './auth-strategy';
import { JwtKeysService } from './jwt-keys.service';

/** Built-in strategy: `Authorization: Bearer <ES256 access token>` tied to a live session. */
@Injectable()
export class BearerJwtStrategy implements AuthStrategy, OnModuleInit {
  readonly name = 'bearer-jwt';

  constructor(
    private readonly registry: AuthStrategyRegistry,
    private readonly keys: JwtKeysService,
    private readonly dbs: DbService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async authenticate(req: Request): Promise<AuthPrincipal | null> {
    const header = req.header('authorization');
    let token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    // EventSource cannot send headers; only the SSE route accepts the token in the query string.
    if (!token && /\/events\/stream$/.test(req.path) && typeof req.query.access_token === 'string') token = req.query.access_token;
    if (!token) return null;
    const claims = await this.keys.verifyAccessToken(token);
    if (!claims) return null;
    const s = await row<{ user_id: string }>(
      this.dbs.db,
      sql`select user_id from session where id = ${claims.sessionId} and revoked_at is null and expires_at > now()`,
    );
    if (!s || s.user_id !== claims.userId) return null;
    return { actor: { type: 'user', id: claims.userId }, userId: claims.userId, sessionId: claims.sessionId };
  }
}
