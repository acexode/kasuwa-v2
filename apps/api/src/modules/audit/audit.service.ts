import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { Observable } from 'rxjs';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { S7_REDIS } from '../usage/redis';
import { computeHash, GENESIS_HASH, HashedFields } from './audit.hash';

export type AuditActor = { type: string; id: string; name?: string };

export type AuditInput = {
  type: string;
  actor: AuditActor;
  category?: string;
  object?: string | null;
  recordId?: string | null;
  ip?: string | null;
  payload?: Record<string, unknown>;
  /** Defaults to now. Tests and replays may pass a timestamp. */
  at?: Date;
};

export type AuditRow = {
  id: string;
  seq: number;
  category: string;
  type: string;
  actor: AuditActor;
  object: string | null;
  recordId: string | null;
  ip: string | null;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
  createdAt: string;
};

export type AuditFilter = {
  category?: string;
  type?: string;
  actorId?: string;
  object?: string;
  recordId?: string;
  from?: string;
  to?: string;
  /** Return rows with seq below this value (newest first paging). */
  before?: number;
  limit?: number;
};

type DbRow = {
  id: string;
  seq: string;
  category: string;
  type: string;
  actor: AuditActor;
  object: string | null;
  record_id: string | null;
  ip: string | null;
  payload: Record<string, unknown>;
  prev_hash: string;
  hash: string;
  created_at: Date | string;
};

const mapRow = (r: DbRow): AuditRow => ({
  id: r.id,
  seq: Number(r.seq),
  category: r.category,
  type: r.type,
  actor: r.actor,
  object: r.object,
  recordId: r.record_id,
  ip: r.ip,
  payload: r.payload,
  prevHash: r.prev_hash,
  hash: r.hash,
  createdAt: new Date(r.created_at).toISOString(),
});

export function categoryOf(type: string): string {
  const p = type.split('.')[0] ?? '';
  if (p === 'record') return 'data';
  if (p === 'auth') return 'auth';
  if (['admin', 'config', 'role', 'member', 'metadata'].includes(p)) return 'admin';
  if (p === 'impersonation') return 'security';
  if (['export', 'file', 'sensitive_field'].includes(p)) return 'access';
  return p || 'other';
}

@Injectable()
export class AuditService implements OnApplicationShutdown {
  private subscribers: Redis[] = [];

  constructor(
    private readonly dbs: DbService,
    @Inject(S7_REDIS) private readonly redis: Redis,
  ) {}

  /** Appends one event to the tenant's hash chain. Serialised per tenant with an advisory lock. */
  async append(tenantId: string, input: AuditInput): Promise<AuditRow> {
    const createdAt = new Date(Math.floor((input.at ?? new Date()).getTime()));
    const saved = await this.dbs.withTenantTx(systemContext(tenantId), async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'audit:' + tenantId}, 0))`);
      const last = await row<{ seq: string; hash: string }>(tx, sql`select seq, hash from audit_event where tenant_id = ${tenantId} order by seq desc limit 1`);
      const seq = last ? Number(last.seq) + 1 : 1;
      const prevHash = last?.hash ?? GENESIS_HASH;
      const f: HashedFields = {
        tenantId,
        seq,
        category: input.category ?? categoryOf(input.type),
        type: input.type,
        actor: input.actor,
        object: input.object ?? null,
        recordId: input.recordId ?? null,
        ip: input.ip ?? null,
        payload: input.payload ?? {},
        createdAt: createdAt.toISOString(),
      };
      const hash = computeHash(prevHash, f);
      const inserted = await row<DbRow>(
        tx,
        sql`insert into audit_event (tenant_id, seq, category, type, actor, object, record_id, ip, payload, prev_hash, hash, created_at)
            values (${tenantId}, ${seq}, ${f.category}, ${f.type}, ${JSON.stringify(f.actor)}::jsonb, ${f.object}, ${f.recordId}, ${f.ip},
                    ${JSON.stringify(f.payload)}::jsonb, ${prevHash}, ${hash}, ${f.createdAt}) returning *`,
      );
      return mapRow(inserted!);
    });
    void this.redis.publish(channel(tenantId), JSON.stringify(saved)).catch(() => undefined);
    return saved;
  }

  /** Convenience for other streams: `audit.log(ctx, 'export.created', { object: 'person' })`. */
  async log(ctx: { tenantId: string; actor: AuditActor }, type: string, extra: Omit<AuditInput, 'type' | 'actor'> = {}): Promise<AuditRow> {
    return this.append(ctx.tenantId, { type, actor: ctx.actor, ...extra });
  }

  async query(tenantId: string, f: AuditFilter = {}): Promise<{ data: AuditRow[]; nextBefore: number | null }> {
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
    const cond = [sql`true`];
    if (f.category) cond.push(sql`category = ${f.category}`);
    if (f.type) cond.push(f.type.endsWith('*') ? sql`type like ${f.type.slice(0, -1) + '%'}` : sql`type = ${f.type}`);
    if (f.actorId) cond.push(sql`actor->>'id' = ${f.actorId}`);
    if (f.object) cond.push(sql`object = ${f.object}`);
    if (f.recordId) cond.push(sql`record_id = ${f.recordId}`);
    if (f.from) cond.push(sql`created_at >= ${f.from}`);
    if (f.to) cond.push(sql`created_at < ${f.to}`);
    if (f.before) cond.push(sql`seq < ${f.before}`);
    const where = sql.join(cond, sql` and `);
    const data = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => rows<DbRow>(tx, sql`select * from audit_event where ${where} order by seq desc limit ${limit + 1}`));
    const page = await this.withNames(tenantId, data.slice(0, limit).map(mapRow));
    return { data: page, nextBefore: data.length > limit ? (page[page.length - 1]?.seq ?? null) : null };
  }

  /**
   * Events store the actor's id; the page should show people's names. Names are looked up now (so a rename shows), only for
   * people who belong to this workspace, and never written back into the tamper-evident chain.
   */
  private async withNames(tenantId: string, page: AuditRow[]): Promise<AuditRow[]> {
    const ids = [...new Set(page.filter((r) => r.actor.type === 'user' && !r.actor.name && /^[0-9a-f-]{36}$/i.test(r.actor.id)).map((r) => r.actor.id))];
    if (!ids.length) return page;
    const people = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => rows<{ id: string; name: string; email: string }>(tx, sql`
      select u.id, u.name, u.email from "user" u join tenant_member m on m.user_id = u.id
      where m.tenant_id = ${tenantId} and u.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`));
    const byId = new Map(people.map((p) => [p.id, p.name || p.email]));
    return page.map((r) => (byId.has(r.actor.id) ? { ...r, actor: { ...r.actor, name: byId.get(r.actor.id) } } : r));
  }

  async exportCsv(tenantId: string, f: AuditFilter = {}): Promise<string> {
    const { data } = await this.query(tenantId, { ...f, limit: 500 });
    const head = ['seq', 'created_at', 'category', 'type', 'actor_type', 'actor_id', 'object', 'record_id', 'ip', 'payload', 'hash'];
    const lines = data.map((r) => [r.seq, r.createdAt, r.category, r.type, r.actor.type, r.actor.id, r.object, r.recordId, r.ip, JSON.stringify(r.payload), r.hash].map(csvCell).join(','));
    return [head.join(','), ...lines].join('\r\n') + '\r\n';
  }

  /** Walks the chain in order. The first remaining row is trusted as the start (retention may have cut older rows). */
  async verify(tenantId: string): Promise<{ ok: boolean; checked: number; startSeq: number | null; fromGenesis: boolean; brokenAtSeq?: number; reason?: string }> {
    const all = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => rows<DbRow>(tx, sql`select * from audit_event where tenant_id = ${tenantId} order by seq asc`));
    const first = all[0];
    if (!first) return { ok: true, checked: 0, startSeq: null, fromGenesis: true };
    let prev = first.prev_hash;
    let expectedSeq = Number(first.seq);
    const startSeq = Number(first.seq);
    const fromGenesis = first.prev_hash === GENESIS_HASH;
    for (const r of all) {
      const seq = Number(r.seq);
      const fail = (reason: string) => ({ ok: false, checked: seq - startSeq, startSeq, fromGenesis, brokenAtSeq: seq, reason });
      if (seq !== expectedSeq) return fail('sequence gap');
      if (r.prev_hash !== prev) return fail('previous hash mismatch');
      const m = mapRow(r);
      const h = computeHash(prev, { tenantId, seq, category: m.category, type: m.type, actor: m.actor, object: m.object, recordId: m.recordId, ip: m.ip, payload: m.payload, createdAt: m.createdAt });
      if (h !== r.hash) return fail('hash mismatch (row altered)');
      prev = r.hash;
      expectedSeq++;
    }
    return { ok: true, checked: all.length, startSeq, fromGenesis };
  }

  // ---- retention -----------------------------------------------------------------------------------------------

  async getRetention(tenantId: string): Promise<number> {
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => row<{ retention_days: number }>(tx, sql`select retention_days from audit_settings`));
    return r?.retention_days ?? 365;
  }

  async setRetention(tenantId: string, days: number): Promise<void> {
    if (!Number.isInteger(days) || days < 1 || days > 1095) throw new RangeError('retention must be 1-1095 days');
    await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
      tx.execute(sql`insert into audit_settings (tenant_id, retention_days) values (${tenantId}, ${days})
                     on conflict (tenant_id) do update set retention_days = excluded.retention_days, updated_at = now()`),
    );
  }

  /** Cron entry point: deletes expired rows (owner only) and makes sure this and next month's partitions exist. */
  async cleanup(): Promise<number> {
    await this.dbs.ownerPool.query(`select kasuwa_audit_ensure_partition(current_date), kasuwa_audit_ensure_partition((current_date + interval '1 month')::date)`);
    const r = await this.dbs.ownerPool.query<{ n: string }>('select kasuwa_audit_cleanup() n');
    return Number(r.rows[0]?.n ?? 0);
  }

  // ---- live tail -----------------------------------------------------------------------------------------------

  /** Cross-process live stream through Redis pub/sub (the API and worker are separate processes). */
  stream(tenantId: string): Observable<AuditRow> {
    return new Observable<AuditRow>((sub) => {
      const r = this.redis.duplicate();
      this.subscribers.push(r);
      r.on('error', () => undefined);
      void r.subscribe(channel(tenantId));
      r.on('message', (_c, msg) => sub.next(JSON.parse(msg) as AuditRow));
      return () => {
        this.subscribers = this.subscribers.filter((x) => x !== r);
        r.disconnect();
      };
    });
  }

  onApplicationShutdown() {
    for (const r of this.subscribers) r.disconnect();
  }
}

const channel = (tenantId: string) => `s7:audit:${tenantId}`;

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
