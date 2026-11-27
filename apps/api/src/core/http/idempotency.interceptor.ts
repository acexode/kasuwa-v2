import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { from, Observable, of } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import { sha256 } from '../crypto/encryption.service';
import { DbService, row } from '../db/db.service';
import type { KasuwaRequest } from '../auth/guards';
import { ProblemException } from './problem';

const TTL_HOURS = 24;

/**
 * Honours `Idempotency-Key` on POST routes that also use `@TenantRoute()`. The first 2xx response is stored for 24h
 * and replayed for retries of the same request; reusing a key with a different body is a 422.
 * Apply with `@UseInterceptors(IdempotencyInterceptor)`.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly dbs: DbService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<KasuwaRequest>();
    const key = req.header('idempotency-key');
    const ctx = req.kasuwaCtx;
    if (req.method !== 'POST' || !key || !ctx) return next.handle();
    if (key.length > 255) throw new ProblemException(400, 'Bad Request', 'Idempotency-Key is too long');

    const requestHash = sha256(`${req.method} ${req.path} ${ctx.userId} ${JSON.stringify(req.body ?? null)}`);
    const status = (Reflect.getMetadata('__httpCode__', context.getHandler()) as number | undefined) ?? 201;

    return from(
      this.dbs.withTenantTx(ctx, (tx) =>
        row<{ request_hash: string; response_body: unknown }>(
          tx,
          sql`select request_hash, response_body from idempotency_key where key = ${key} and created_at > now() - make_interval(hours => ${TTL_HOURS})`,
        ),
      ),
    ).pipe(
      mergeMap((hit) => {
        const res = context.switchToHttp().getResponse<Response>();
        if (hit) {
          if (hit.request_hash !== requestHash) {
            throw new ProblemException(422, 'Unprocessable Entity', 'Idempotency-Key was already used with a different request', undefined, 'idempotency-mismatch');
          }
          res.setHeader('Idempotent-Replay', 'true');
          return of(hit.response_body);
        }
        return next.handle().pipe(
          mergeMap(async (body) => {
            await this.dbs.withTenantTx(ctx, (tx) =>
              tx.execute(sql`insert into idempotency_key (tenant_id, key, user_id, request_hash, response_status, response_body)
                values (${ctx.tenantId}, ${key}, ${ctx.userId}, ${requestHash}, ${status}, ${JSON.stringify(body ?? null)}::jsonb)
                on conflict (tenant_id, key) do update set request_hash = excluded.request_hash, response_status = excluded.response_status,
                  response_body = excluded.response_body, created_at = now()
                where idempotency_key.created_at <= now() - make_interval(hours => ${TTL_HOURS})`),
            );
            return body;
          }),
        );
      }),
    );
  }
}
