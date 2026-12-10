import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { S7_REDIS, WINDOW_LUA } from './redis';
import {
  CheckRequest,
  CheckResult,
  CreditGrantKind,
  DEFAULT_RATE_TABLE,
  LimitKind,
  RecordRequest,
  SubjectType,
  UsageLimit,
  UsageSubject,
  WindowUnit,
} from './usage.types';
import { bucketFor, periodStart } from './windows';

type LimitRow = {
  id: string;
  tenant_id: string;
  kind: LimitKind;
  metric: string;
  subject_type: SubjectType;
  subject_id: string | null;
  window_unit: WindowUnit | null;
  window_size: number;
  max_value: string;
  enabled: boolean;
};

const toLimit = (r: LimitRow): UsageLimit => ({
  id: r.id,
  tenantId: r.tenant_id,
  kind: r.kind,
  metric: r.metric,
  subjectType: r.subject_type,
  subjectId: r.subject_id,
  windowUnit: r.window_unit,
  windowSize: r.window_size,
  maxValue: Number(r.max_value),
  enabled: r.enabled,
});

const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * The small, stable API every stream uses:
 *   `check()`  before doing work. Consumes rate limits; tests quota, stock, credits and member allowance.
 *   `record()` after doing work. Books the usage event, deducts credits, advances quota counters.
 */
@Injectable()
export class UsageService {
  constructor(
    private readonly dbs: DbService,
    @Inject(S7_REDIS) private readonly redis: Redis,
  ) {}

  private tx<T>(tenantId: string, fn: Parameters<DbService['withTenantTx']>[1]) {
    return this.dbs.withTenantTx(systemContext(tenantId), fn) as Promise<T>;
  }

  // ---- limits (CRUD) -------------------------------------------------------------------------------------------

  async listLimits(tenantId: string): Promise<UsageLimit[]> {
    const r = await this.tx<LimitRow[]>(tenantId, (tx) => rows<LimitRow>(tx, sql`select * from usage_limit order by created_at`));
    return r.map(toLimit);
  }

  async upsertLimit(
    tenantId: string,
    input: Omit<UsageLimit, 'id' | 'tenantId' | 'enabled' | 'windowSize'> & { id?: string; enabled?: boolean; windowSize?: number },
  ): Promise<UsageLimit> {
    const r = await this.tx<LimitRow>(tenantId, async (tx) => {
      if (input.id) {
        return (await row<LimitRow>(
          tx,
          sql`update usage_limit set kind=${input.kind}, metric=${input.metric}, subject_type=${input.subjectType}, subject_id=${input.subjectId},
              window_unit=${input.windowUnit}, window_size=${input.windowSize ?? 1}, max_value=${input.maxValue}, enabled=${input.enabled ?? true}, updated_at=now()
              where id=${input.id} returning *`,
        ))!;
      }
      return (await row<LimitRow>(
        tx,
        sql`insert into usage_limit (tenant_id, kind, metric, subject_type, subject_id, window_unit, window_size, max_value, enabled)
            values (${tenantId}, ${input.kind}, ${input.metric}, ${input.subjectType}, ${input.subjectId}, ${input.windowUnit}, ${input.windowSize ?? 1}, ${input.maxValue}, ${input.enabled ?? true})
            returning *`,
      ))!;
    });
    return toLimit(r);
  }

  async deleteLimit(tenantId: string, id: string): Promise<void> {
    await this.tx(tenantId, (tx) => tx.execute(sql`delete from usage_limit where id=${id}`));
  }

  async addOverride(tenantId: string, limitId: string, maxValue: number, expiresAt: Date, subjectId: string | null = null, createdBy: string | null = null) {
    return this.tx(tenantId, (tx) =>
      row(
        tx,
        sql`insert into usage_limit_override (tenant_id, limit_id, subject_id, max_value, expires_at, created_by)
            values (${tenantId}, ${limitId}, ${subjectId}, ${maxValue}, ${expiresAt.toISOString()}, ${createdBy}) returning *`,
      ),
    );
  }

  // ---- check ---------------------------------------------------------------------------------------------------

  private async applicable(tenantId: string, metric: string, subjects: UsageSubject[]) {
    return this.tx<Array<LimitRow & { override_max: string | null }>>(tenantId, (tx) =>
      rows(
        tx,
        sql`select l.*, (select max(o.max_value) from usage_limit_override o
              where o.limit_id = l.id and o.expires_at > now() and (o.subject_id is null or o.subject_id = any(${sql.raw(
                `array[${subjects.filter((s) => s.id).map((s) => `'${uuidSafe(s.id!)}'::uuid`).join(',') || 'null::uuid'}]`,
              )}))) as override_max
            from usage_limit l where l.enabled and l.metric = ${metric}`,
      ),
    );
  }

  async check(req: CheckRequest): Promise<CheckResult> {
    const quantity = req.quantity ?? 1;
    const subjects: UsageSubject[] = [{ type: 'tenant', id: req.tenantId }, ...(req.subjects ?? [])];
    if (req.memberId) subjects.push({ type: 'member', id: req.memberId });
    const limits = await this.applicable(req.tenantId, req.metric, subjects);
    const now = Date.now();

    for (const l of limits) {
      // Which counter does this limit apply to?
      let subjectKey: string | null;
      if (l.subject_type === 'tenant') subjectKey = req.tenantId;
      else {
        const s = subjects.find((x) => x.type === l.subject_type && x.id && (l.subject_id === null || l.subject_id === x.id));
        subjectKey = s?.id ?? null;
      }
      if (!subjectKey) continue;
      const max = l.override_max !== null ? Number(l.override_max) : Number(l.max_value);

      if (l.kind === 'stock') {
        const cur = Number((await this.redis.get(stockKey(req.tenantId, l.id, subjectKey))) ?? 0);
        if (cur + quantity > max) return { allowed: false, reason: 'stock_exceeded', limitId: l.id, limit: max, used: cur };
        continue;
      }
      const unit = l.window_unit ?? (l.kind === 'rate' ? 'minute' : 'month');
      const b = bucketFor(unit, l.window_size, now);
      const key = counterKey(req.tenantId, l.id, subjectKey, b.key);
      // Rate limits consume on check; quota usage is booked by record().
      const res = (await this.redis.eval(WINDOW_LUA, 1, key, String(quantity), String(max), String(b.ttlMs), l.kind === 'rate' ? '1' : '0')) as [number, string, number];
      if (res[0] === 0) {
        return {
          allowed: false,
          reason: l.kind === 'rate' ? 'rate_limited' : 'quota_exceeded',
          limitId: l.id,
          limit: max,
          used: Number(res[1]),
          retryAfterMs: Math.max(0, b.endMs - now),
        };
      }
    }

    const credit = await this.creditGate(req);
    if (credit) return credit;
    return { allowed: true };
  }

  /** Credits are enforced only for tenants that hold at least one grant (no grants = metering only). */
  private async creditGate(req: CheckRequest): Promise<CheckResult | null> {
    const rate = (await this.rateTable(req.tenantId))[req.metric] ?? 0;
    if (rate <= 0) return null;
    const { hasGrants, balance } = await this.tx<{ hasGrants: boolean; balance: number }>(req.tenantId, async (tx) => {
      const r = await row<{ n: string; bal: string | null }>(
        tx,
        sql`select count(*) n, coalesce(sum(remaining) filter (where expires_at is null or expires_at > now()), 0) bal from credit_grant`,
      );
      return { hasGrants: Number(r?.n) > 0, balance: Number(r?.bal ?? 0) };
    });
    if (hasGrants && balance <= 0) return { allowed: false, reason: 'no_credits' };
    if (req.memberId) {
      const allowance = await this.tx<{ period: 'day' | 'week' | 'month'; amount: string } | undefined>(req.tenantId, (tx) =>
        row(tx, sql`select period, amount from credit_allowance where member_id=${req.memberId}`),
      );
      if (allowance) {
        const used = await this.memberCredits(req.tenantId, req.memberId, allowance.period);
        if (used >= Number(allowance.amount)) return { allowed: false, reason: 'member_allowance_exceeded', limit: Number(allowance.amount), used };
      }
    }
    return null;
  }

  private async memberCredits(tenantId: string, memberId: string, period: 'day' | 'week' | 'month'): Promise<number> {
    const from = periodStart(period).toISOString().slice(0, 10);
    const r = await this.tx<{ c: string }>(tenantId, (tx) =>
      row(tx, sql`select coalesce(sum(credits),0) c from usage_rollup where member_id=${memberId} and day >= ${from}::date`) as Promise<{ c: string }>,
    );
    return Number(r.c);
  }

  // ---- record --------------------------------------------------------------------------------------------------

  async rateTable(tenantId: string): Promise<Record<string, number>> {
    const r = await this.tx<{ rate_table: Record<string, number> } | undefined>(tenantId, (tx) => row(tx, sql`select rate_table from usage_config`));
    return { ...DEFAULT_RATE_TABLE, ...(r?.rate_table ?? {}) };
  }

  /** The saved rate table (over the defaults), the credit price and the rollover cap, as the admin screen edits them. */
  async rates(tenantId: string): Promise<{ rateTable: Record<string, number>; currency: string; creditPriceMinor: number; rolloverCap: number | null }> {
    const r = await this.tx<{ currency: string; credit_price_minor: string; rollover_cap: string | null } | undefined>(tenantId, (tx) => row(tx, sql`select currency, credit_price_minor, rollover_cap from usage_config`));
    return { rateTable: await this.rateTable(tenantId), currency: r?.currency ?? 'NGN', creditPriceMinor: Number(r?.credit_price_minor ?? 100), rolloverCap: r?.rollover_cap == null ? null : Number(r.rollover_cap) };
  }

  async setRateTable(tenantId: string, rateTable: Record<string, number>, opts: { rolloverCap?: number | null; currency?: string; creditPriceMinor?: number } = {}) {
    await this.tx(tenantId, (tx) =>
      tx.execute(
        sql`insert into usage_config (tenant_id, rate_table, rollover_cap, currency, credit_price_minor)
            values (${tenantId}, ${JSON.stringify(rateTable)}::jsonb, ${opts.rolloverCap ?? null}, ${opts.currency ?? 'NGN'}, ${opts.creditPriceMinor ?? 100})
            on conflict (tenant_id) do update set rate_table = excluded.rate_table, rollover_cap = excluded.rollover_cap,
              currency = excluded.currency, credit_price_minor = excluded.credit_price_minor, updated_at = now()`,
      ),
    );
  }

  async record(req: RecordRequest): Promise<{ credits: number; uncovered: number }> {
    const rate = (await this.rateTable(req.tenantId))[req.kind] ?? 0;
    const credits = req.credits ?? req.quantity * rate;
    const subjects: UsageSubject[] = [{ type: 'tenant', id: req.tenantId }, ...(req.subjects ?? [])];
    if (req.memberId) subjects.push({ type: 'member', id: req.memberId });
    const primary = (req.subjects ?? [])[0];

    const uncovered = await this.tx<number>(req.tenantId, async (tx) => {
      await tx.execute(
        sql`insert into usage_event (tenant_id, kind, subject_type, subject_id, member_id, quantity, credits, meta)
            values (${req.tenantId}, ${req.kind}, ${primary?.type ?? 'tenant'}, ${primary?.id ?? null}, ${req.memberId ?? null}, ${req.quantity}, ${credits}, ${JSON.stringify(req.meta ?? {})}::jsonb)`,
      );
      await tx.execute(
        sql`insert into usage_rollup (tenant_id, day, kind, member_id, quantity, credits, events)
            values (${req.tenantId}, (now() at time zone 'utc')::date, ${req.kind}, ${req.memberId ?? NIL}, ${req.quantity}, ${credits}, 1)
            on conflict (tenant_id, day, kind, member_id) do update set quantity = usage_rollup.quantity + excluded.quantity,
              credits = usage_rollup.credits + excluded.credits, events = usage_rollup.events + 1`,
      );
      return credits > 0 ? this.deduct(tx, credits) : 0;
    });

    // Advance quota counters for every applicable limit.
    const limits = await this.applicable(req.tenantId, req.kind, subjects);
    const now = Date.now();
    for (const l of limits) {
      if (l.kind !== 'quota') continue;
      const subjectKey = l.subject_type === 'tenant' ? req.tenantId : subjects.find((x) => x.type === l.subject_type && x.id && (l.subject_id === null || l.subject_id === x.id))?.id;
      if (!subjectKey) continue;
      const b = bucketFor(l.window_unit ?? 'month', l.window_size, now);
      const key = counterKey(req.tenantId, l.id, subjectKey, b.key);
      await this.redis.incrbyfloat(key, req.quantity);
      if ((await this.redis.pttl(key)) < 0) await this.redis.pexpire(key, b.ttlMs);
    }
    return { credits, uncovered };
  }

  /** Stock limits are gauges: the owning stream sets the current level (e.g. seats, stored files). */
  async setStock(tenantId: string, limitId: string, subjectId: string, value: number): Promise<void> {
    await this.redis.set(stockKey(tenantId, limitId, subjectId), String(value));
  }

  // ---- credits -------------------------------------------------------------------------------------------------

  /** Spends from the soonest-expiring grants first. Returns credits that no grant covered. */
  private async deduct(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], credits: number): Promise<number> {
    const grants = await rows<{ id: string; remaining: string }>(
      tx,
      sql`select id, remaining from credit_grant where remaining > 0 and (expires_at is null or expires_at > now())
          order by expires_at nulls last, created_at for update`,
    );
    let left = credits;
    for (const g of grants) {
      if (left <= 0) break;
      const take = Math.min(left, Number(g.remaining));
      await tx.execute(sql`update credit_grant set remaining = remaining - ${take} where id = ${g.id}`);
      left -= take;
    }
    return Math.max(0, left);
  }

  async grant(tenantId: string, kind: CreditGrantKind, amount: number, opts: { expiresAt?: Date | null; note?: string; createdBy?: string | null } = {}) {
    return this.tx<{ id: string }>(tenantId, (tx) =>
      row(
        tx,
        sql`insert into credit_grant (tenant_id, kind, amount, remaining, expires_at, note, created_by)
            values (${tenantId}, ${kind}, ${amount}, ${amount}, ${opts.expiresAt ? opts.expiresAt.toISOString() : null}, ${opts.note ?? null}, ${opts.createdBy ?? null}) returning *`,
      ) as Promise<{ id: string }>,
    );
  }

  async balance(tenantId: string): Promise<{ balance: number; grants: unknown[]; currency: string; creditPriceMinor: number; valueMinor: number }> {
    return this.tx(tenantId, async (tx) => {
      const grants = await rows(tx, sql`select * from credit_grant order by created_at desc limit 100`);
      const b = await row<{ bal: string }>(tx, sql`select coalesce(sum(remaining),0) bal from credit_grant where expires_at is null or expires_at > now()`);
      const cfg = await row<{ currency: string; credit_price_minor: string }>(tx, sql`select currency, credit_price_minor from usage_config`);
      const balance = Number(b?.bal ?? 0);
      const creditPriceMinor = Number(cfg?.credit_price_minor ?? 100);
      return { balance, grants, currency: cfg?.currency ?? 'NGN', creditPriceMinor, valueMinor: Math.round(balance * creditPriceMinor) };
    });
  }

  /** Converts credits to a price in the tenant currency (minor units). */
  async priceMinor(tenantId: string, credits: number): Promise<{ currency: string; amountMinor: number }> {
    const b = await this.balance(tenantId);
    return { currency: b.currency, amountMinor: Math.round(credits * b.creditPriceMinor) };
  }

  /** At period end: unspent, expired grants roll into one `rollover` grant, capped by `usage_config.rollover_cap`. */
  async rolloverExpired(tenantId: string): Promise<number> {
    return this.tx<number>(tenantId, async (tx) => {
      const expired = await rows<{ id: string; remaining: string }>(tx, sql`select id, remaining from credit_grant where remaining > 0 and expires_at <= now() and kind <> 'rollover' for update`);
      const total = expired.reduce((a, g) => a + Number(g.remaining), 0);
      if (!total) return 0;
      const cfg = await row<{ rollover_cap: string | null }>(tx, sql`select rollover_cap from usage_config`);
      const cap = cfg?.rollover_cap != null ? Number(cfg.rollover_cap) : Infinity;
      const carried = Math.min(total, cap);
      for (const g of expired) await tx.execute(sql`update credit_grant set remaining = 0 where id = ${g.id}`);
      if (carried > 0) {
        await tx.execute(sql`insert into credit_grant (tenant_id, kind, amount, remaining, note) values (${tenantId}, 'rollover', ${carried}, ${carried}, 'rollover')`);
      }
      return carried;
    });
  }

  async setAllowance(tenantId: string, memberId: string, amount: number, period: 'day' | 'week' | 'month' = 'month') {
    await this.tx(tenantId, (tx) =>
      tx.execute(
        sql`insert into credit_allowance (tenant_id, member_id, period, amount) values (${tenantId}, ${memberId}, ${period}, ${amount})
            on conflict (tenant_id, member_id) do update set period = excluded.period, amount = excluded.amount`,
      ),
    );
  }

  // ---- reporting -----------------------------------------------------------------------------------------------

  /** Figures that exist without a billing system: seats in use, file storage and messages this month. */
  async overview(tenantId: string) {
    return this.tx<{ members: number; invited: number; storageBytes: number; emails: number; chats: number; periodStart: string }>(tenantId, async (tx) => {
      const r = await row<{ members: number; invited: number; storage: string | null; emails: number; chats: number; period_start: string }>(
        tx,
        sql`select
              (select count(*)::int from tenant_member where status = 'active') as members,
              (select count(*)::int from tenant_member where status = 'invited') as invited,
              (select coalesce(sum(file_size), 0)::text from attachment where deleted_at is null) as storage,
              (select count(*)::int from message where sent_at >= date_trunc('month', now()) and deleted_at is null) as emails,
              (select count(*)::int from chat_message where created_at >= date_trunc('month', now()) and deleted_at is null) as chats,
              to_char(date_trunc('month', now()), 'YYYY-MM-DD') as period_start`,
      );
      return { members: r!.members, invited: r!.invited, storageBytes: Number(r!.storage ?? 0), emails: r!.emails, chats: r!.chats, periodStart: r!.period_start };
    });
  }

  async summary(tenantId: string, days = 30) {
    return this.tx(tenantId, async (tx) => {
      const byKind = await rows(
        tx,
        sql`select kind, sum(quantity) quantity, sum(credits) credits, sum(events) events from usage_rollup where day >= current_date - ${days}::int group by kind order by credits desc`,
      );
      const byMember = await rows(
        tx,
        sql`select member_id, sum(credits) credits, sum(events) events from usage_rollup where day >= current_date - ${days}::int group by member_id order by credits desc`,
      );
      return { byKind, byMember };
    });
  }
}

const counterKey = (t: string, limitId: string, subject: string, bucket: string) => `s7:usage:${t}:${limitId}:${subject}:${bucket}`;
const stockKey = (t: string, limitId: string, subject: string) => `s7:stock:${t}:${limitId}:${subject}`;

function uuidSafe(s: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Error('Invalid uuid');
  return s;
}
