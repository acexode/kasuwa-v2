import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { DbService, row } from '../db/db.service';
import { RedisService } from '../redis/redis.module';
import { AuthPrincipal, AuthStrategy, AuthStrategyRegistry } from './auth-strategy';
import { JwtKeysService } from './jwt-keys.service';
import { QUERY_AUTH_PATH } from './query-auth-path';

/** Built-in strategy: `Authorization: Bearer <ES256 access token>` tied to a live session. */
@Injectable()
export class BearerJwtStrategy implements AuthStrategy, OnModuleInit {
  readonly name = 'bearer-jwt';

  constructor(
    private readonly registry: AuthStrategyRegistry,
    private readonly keys: JwtKeysService,
    private readonly dbs: DbService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async authenticate(req: Request): Promise<AuthPrincipal | null> {
    const header = req.header('authorization');
    let token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    // EventSource cannot send headers; only the SSE routes in QUERY_AUTH_PATH accept the token in the query string.
    if (!token && QUERY_AUTH_PATH.test(req.path) && typeof req.query.access_token === 'string') token = req.query.access_token;
    if (!token) return null;
    const claims = await this.keys.verifyAccessToken(token);
    if (!claims) return null;
    const s = await row<{ user_id: string }>(
      this.dbs.db,
      sql`select user_id from session where id = ${claims.sessionId} and revoked_at is null and expires_at > now()`,
    );
    if (!s || s.user_id !== claims.userId) return null;
    this.touchAfterResponse(req, claims.sessionId);
    return { actor: { type: 'user', id: claims.userId }, userId: claims.userId, sessionId: claims.sessionId };
  }

  /**
   * Bumps `session.last_active_at` at most once a minute per session (Redis lock). Runs after the response so the
   * idle-timeout check of the same request still sees the previous activity time.
   */
  private touchAfterResponse(req: Request, sessionId: string): void {
    req.res?.once('finish', () => {
      void (async () => {
        try {
          const first = await this.redis.client.set(`kasuwa:session-active:${sessionId}`, '1', 'EX', 60, 'NX');
          if (first !== 'OK') return;
          await this.dbs.db.execute(sql`update session set last_active_at = now() where id = ${sessionId} and revoked_at is null`);
        } catch {
          // best effort: activity tracking must never fail a request
        }
      })();
    });
  }
}
