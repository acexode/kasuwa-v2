import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { badRequest, notFound } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { matchesPattern } from '../webhooks/delivery';
import { nextCronRun } from '../workflows/triggers/builtin';
import { textArray } from '../workflows/sql';
import { IsolatedVmSandbox } from './sandbox';
import type { Filter } from '../workflows/shared';

const TriggersSchema = z.object({
  http: z.object({ path: z.string().regex(/^[a-z0-9][a-z0-9/_-]{0,80}$/i) }).optional(),
  cron: z.object({ expression: z.string() }).optional(),
  event: z.object({ pattern: z.string(), object: z.string().optional() }).optional(),
});
const FnSchema = z.object({
  name: z.string().regex(/^[a-z][a-zA-Z0-9_-]{1,60}$/),
  code: z.string().max(100_000),
  timeoutMs: z.number().int().min(100).max(30_000).default(5000),
  isActive: z.boolean().default(true),
  triggers: TriggersSchema.default({}),
  env: z.array(z.object({ name: z.string().regex(/^[A-Z][A-Z0-9_]*$/), value: z.string().optional(), isSecret: z.boolean().default(true) })).max(50).optional(),
});

type FnRow = { id: string; name: string; code: string; timeout_ms: number; is_active: boolean; triggers: z.infer<typeof TriggersSchema> };
export type FnResult = { ok: boolean; value?: unknown; error?: string; logs: string[] };

@Injectable()
export class LogicFunctionsService {
  private readonly log = new Logger(LogicFunctionsService.name);
  private readonly sandbox = new IsolatedVmSandbox();

  constructor(
    private readonly dbs: DbService,
    private readonly crypto: EncryptionService,
    private readonly records: RecordsService,
    private readonly redis: RedisService,
  ) {}

  /* ---------- CRUD ---------- */

  private async dto(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], f: FnRow) {
    const env = await rows<{ name: string; value_enc: string; is_secret: boolean }>(tx, sql`select name, value_enc, is_secret from logic_function_secret where function_id = ${f.id} order by name`);
    return {
      id: f.id, name: f.name, code: f.code, timeoutMs: f.timeout_ms, isActive: f.is_active, triggers: f.triggers,
      env: env.map((e) => ({ name: e.name, isSecret: e.is_secret, ...(e.is_secret ? {} : { value: this.crypto.decrypt(e.value_enc) }) })),
    };
  }

  async list(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const fs = await rows<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function order by name`);
      return Promise.all(fs.map((f) => this.dto(tx, f)));
    });
  }

  /** Create or update. Omitted env values keep their stored value; secrets are never returned. */
  async save(ctx: RequestContext, input: unknown, id?: string) {
    const p = FnSchema.safeParse(input);
    if (!p.success) throw badRequest('Invalid function', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const d = p.data;
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const fid = id ?? uuidv7();
      if (id && !(await row(tx, sql`select 1 from logic_function where id = ${id}`))) throw notFound('Function not found');
      await tx.execute(sql`insert into logic_function (id, tenant_id, name, code, timeout_ms, triggers, is_active)
        values (${fid}, ${ctx.tenantId}, ${d.name}, ${d.code}, ${d.timeoutMs}, ${JSON.stringify(d.triggers)}::jsonb, ${d.isActive})
        on conflict (id) do update set name = excluded.name, code = excluded.code, timeout_ms = excluded.timeout_ms, triggers = excluded.triggers, is_active = excluded.is_active, updated_at = now()`);
      if (d.env) {
        const names = d.env.map((e) => e.name);
        await tx.execute(sql`delete from logic_function_secret where function_id = ${fid} and not (name = any(${textArray(names)}))`);
        for (const e of d.env) {
          if (e.value === undefined) continue;
          await tx.execute(sql`insert into logic_function_secret (tenant_id, function_id, name, value_enc, is_secret) values (${ctx.tenantId}, ${fid}, ${e.name}, ${this.crypto.encrypt(e.value)}, ${e.isSecret})
            on conflict (function_id, name) do update set value_enc = excluded.value_enc, is_secret = excluded.is_secret`);
        }
      }
      const f = (await row<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function where id = ${fid}`))!;
      return this.dto(tx, f);
    });
  }

  async logs(ctx: RequestContext, id: string) {
    return this.dbs.withTenantTx(ctx, async (tx) =>
      (await rows<{ id: string; trigger_type: string; ok: boolean; duration_ms: number; logs: string[]; error: string | null; created_at: unknown }>(tx, sql`select * from logic_function_log where function_id = ${id} order by created_at desc limit 50`))
        .map((l) => ({ id: l.id, triggerType: l.trigger_type, ok: l.ok, durationMs: l.duration_ms, logs: l.logs, error: l.error, createdAt: toIso(l.created_at) })),
    );
  }

  /* ---------- execution ---------- */

  /** Host functions a function may call. Every call is made as a system actor scoped to the tenant. */
  private sdk(ctx: RequestContext) {
    const t = <T>(fn: Parameters<DbService['withTenantTx']>[1]) => this.dbs.withTenantTx(ctx, fn) as Promise<T>;
    return {
      records_find: async (object: unknown, filter: unknown, limit: unknown) => t<unknown>(async (tx) => (await this.records.list(tx, ctx, String(object), { filter: filter as Filter | undefined, limit: Math.min(Number(limit) || 50, 200) })).data),
      records_create: async (object: unknown, data: unknown) => t<unknown>((tx) => this.records.create(tx, ctx, String(object), data as Record<string, unknown>)),
      records_update: async (object: unknown, id: unknown, data: unknown) => t<unknown>((tx) => this.records.update(tx, ctx, String(object), String(id), data as Record<string, unknown>)),
    };
  }

  private async execute(ctx: RequestContext, f: FnRow, input: unknown, triggerType: string): Promise<FnResult> {
    const started = Date.now();
    const env = await this.dbs.withTenantTx(ctx, async (tx) => Object.fromEntries((await rows<{ name: string; value_enc: string }>(tx, sql`select name, value_enc from logic_function_secret where function_id = ${f.id}`)).map((e) => [e.name, this.crypto.decrypt(e.value_enc)])));
    // The sandbox exposes flat names; `ctx.sdk.records.find(...)` is built from them inside the isolate prelude.
    const prelude = 'const __r = ctx.sdk; ctx.sdk = { records: { find: (o, f, l) => __r.records_find(o, f, l), create: (o, d) => __r.records_create(o, d), update: (o, i, d) => __r.records_update(o, i, d) } };\n';
    const r = await this.sandbox.run({ code: prelude + f.code, input, env, limits: { timeoutMs: f.timeout_ms, memoryMb: 64 }, sdk: this.sdk(ctx) });
    const result: FnResult = r.ok ? { ok: true, value: r.value, logs: r.logs } : { ok: false, error: r.error, logs: r.logs };
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`insert into logic_function_log (tenant_id, function_id, trigger_type, ok, duration_ms, logs, error)
      values (${ctx.tenantId}, ${f.id}, ${triggerType}, ${result.ok}, ${Date.now() - started}, ${JSON.stringify(result.logs)}::jsonb, ${result.error ?? null})`));
    return result;
  }

  private async byId(ctx: RequestContext, id: string): Promise<FnRow> {
    const f = await this.dbs.withTenantTx(ctx, (tx) => row<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function where id = ${id}`));
    if (!f) throw notFound('Function not found');
    return f;
  }

  async test(ctx: RequestContext, id: string, input: unknown): Promise<FnResult> {
    return this.execute(ctx, await this.byId(ctx, id), input, 'test');
  }

  /** Workflow action `call_logic_function`: throws on failure so the step fails and can retry. */
  async invokeByName(ctx: RequestContext, name: string, input: unknown): Promise<unknown> {
    const f = await this.dbs.withTenantTx(ctx, (tx) => row<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function where name = ${name} and is_active`));
    if (!f) throw new Error(`Logic function "${name}" not found`);
    const r = await this.execute(ctx, f, input, 'workflow');
    if (!r.ok) throw new Error(r.error);
    return r.value;
  }

  /** Public HTTP route: `/fn/:tenant/:path`. Returns a status, headers-less JSON body. */
  async handleHttp(tenantSlug: string, path: string, req: { method: string; query: unknown; body: unknown; headers: Record<string, unknown> }): Promise<{ status: number; body: unknown }> {
    const tenant = await this.dbs.withGlobalTx((tx) => row<{ id: string; default_time_zone: string }>(tx, sql`select id, default_time_zone from tenant where slug = ${tenantSlug} and status = 'active'`));
    if (!tenant) return { status: 404, body: { error: 'not found' } };
    const ctx = systemContext(tenant.id);
    const f = await this.dbs.withTenantTx(ctx, (tx) => row<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function where is_active and triggers #>> '{http,path}' = ${path}`));
    if (!f) return { status: 404, body: { error: 'not found' } };
    const safeHeaders = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['authorization', 'cookie'].includes(k.toLowerCase())));
    const r = await this.execute(ctx, f, { method: req.method, query: req.query, body: req.body, headers: safeHeaders }, 'http');
    if (!r.ok) return { status: 500, body: { error: 'function failed' } };
    const v = r.value as { status?: number; body?: unknown } | null;
    return v && typeof v === 'object' && typeof v.status === 'number' ? { status: v.status, body: v.body ?? null } : { status: 200, body: r.value };
  }

  @OnKasuwaEvent('*')
  async onEvent(event: KasuwaEvent): Promise<void> {
    const ctx = systemContext(event.tenantId);
    const fs = await this.dbs.withTenantTx(ctx, (tx) => rows<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function where is_active and triggers ? 'event'`));
    for (const f of fs) {
      const ev = f.triggers.event;
      if (!ev || !matchesPattern(ev.pattern, event.type) || (ev.object && ev.object !== event.object)) continue;
      if ((await this.redis.client.set(`fn:seen:${f.id}:${event.id}`, '1', 'EX', 3600, 'NX')) !== 'OK') continue;
      await this.execute(ctx, f, { event: { id: event.id, type: event.type, object: event.object, recordId: event.recordId, payload: event.payload } }, 'event').catch((e) => this.log.error(`function ${f.name} failed: ${(e as Error).message}`));
    }
  }

  /** Minute tick for cron-triggered functions. */
  async tick(tenantId: string, timeZone: string, now = new Date()): Promise<void> {
    const ctx = systemContext(tenantId);
    const fs = await this.dbs.withTenantTx(ctx, (tx) => rows<FnRow>(tx, sql`select id, name, code, timeout_ms, is_active, triggers from logic_function where is_active and triggers ? 'cron'`));
    for (const f of fs) {
      try {
        const due = nextCronRun(f.triggers.cron!.expression, timeZone, new Date(now.getTime() - 60_000));
        if (due.getTime() > now.getTime()) continue;
        if ((await this.redis.client.set(`fn:cron:${f.id}:${due.toISOString()}`, '1', 'EX', 3600, 'NX')) !== 'OK') continue;
        await this.execute(ctx, f, { firedAt: due.toISOString() }, 'cron');
      } catch (e) {
        this.log.error(`cron function ${f.name} failed: ${(e as Error).message}`);
      }
    }
  }
}
