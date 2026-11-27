import { Injectable, Logger, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Filter } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { badRequest, notFound } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { RecordsService } from '../../core/records/records.service';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { buildAnonymisePatch } from './anonymise';
import { CertificateService } from './certificate.service';
import { LegalHoldService } from './legal-hold.service';

/** Objects retention may never touch: they are the compliance evidence itself. */
export const RETENTION_PROTECTED_OBJECTS = new Set(['legalHold', 'retentionPolicy', 'dsarRequest']);
const SCAN_LIMIT = 5000;
const ACT_LIMIT = 1000;
const PAGE = 200;

export type Policy = {
  id: string; name: string; object: string; programmeId: string | null; ageField: string; ageDays: number;
  criteria: Filter | null; action: 'DELETE' | 'ANONYMISE'; anonymiseFields: string[] | null; isActive: boolean;
};
type PolicyRow = {
  id: string; name: string; object_api_name: string; scope_programme_id: string | null; age_field: string; age_days: number;
  criteria: Filter | null; action: 'DELETE' | 'ANONYMISE'; anonymise_fields: string[] | null; is_active: boolean;
};
const toPolicy = (r: PolicyRow): Policy => ({
  id: r.id, name: r.name, object: r.object_api_name, programmeId: r.scope_programme_id, ageField: r.age_field, ageDays: Number(r.age_days),
  criteria: r.criteria, action: r.action, anonymiseFields: r.anonymise_fields, isActive: r.is_active,
});

export type RetentionReport = {
  policyId: string; policyName: string; object: string; action: string; dryRun: boolean; cutoff: string;
  matched: number; heldCount: number; eligible: number; held: { id: string; holds: string[] }[];
  sampleIds: string[]; truncated: boolean;
  deleted: number; anonymised: number; failed: number; certificateId: string | null;
};

@Injectable()
export class RetentionService implements OnModuleInit {
  private readonly log = new Logger(RetentionService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
    private readonly holds: LegalHoldService,
    private readonly certs: CertificateService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly workers: WorkerRegistry,
  ) {}

  onModuleInit(): void {
    this.hooks.register({
      id: 'w49-retention-validate', objects: ['retentionPolicy'], ops: ['create', 'update'], order: 20,
      run: async ({ ctx, op, before, patch, tx }) => {
        const m = { ...(before ?? {}), ...patch } as Record<string, unknown>;
        const errors: { field: string; message: string }[] = [];
        const idx = await this.metadata.index(ctx.tenantId, tx);
        const obj = idx.object(String(m.objectApiName ?? ''));
        if (!obj || !obj.isActive) errors.push({ field: 'objectApiName', message: 'Unknown object' });
        else if (RETENTION_PROTECTED_OBJECTS.has(obj.apiName)) errors.push({ field: 'objectApiName', message: 'This object is protected from retention policies' });
        else {
          const f = obj.fields.find((x) => x.apiName === m.ageField);
          if (!f || (f.type !== 'DATE_TIME' && f.type !== 'DATE')) errors.push({ field: 'ageField', message: 'Must be a date or date-time field of the object' });
          if (m.action === 'ANONYMISE' && Array.isArray(m.anonymiseFields)) {
            for (const n of m.anonymiseFields as string[]) if (!obj.fields.some((x) => x.apiName === n)) errors.push({ field: 'anonymiseFields', message: `Unknown field "${n}"` });
          }
        }
        if (Number(m.ageDays) < 1) errors.push({ field: 'ageDays', message: 'Must be at least 1 day' });
        void op;
        if (errors.length) throw new UnprocessableEntityException({ message: 'Invalid retention policy', errors });
      },
    });
    this.workers.register({
      name: 'w49-retention',
      start: () => {
        // Hourly check; each tenant's policies run at most once a calendar day.
        this.timer = setInterval(() => void this.runDue().catch((e) => this.log.error(`retention run failed: ${(e as Error).message}`)), 3600_000);
      },
      stop: () => clearInterval(this.timer),
    });
  }

  async listPolicies(tx: Tx, onlyActive = false): Promise<Policy[]> {
    const r = await rows<PolicyRow>(tx, sql`select id, name, object_api_name, scope_programme_id, age_field, age_days, criteria, action, anonymise_fields, is_active from retention_policy where deleted_at is null ${onlyActive ? sql`and is_active` : sql``} order by created_at`);
    return r.map(toPolicy);
  }

  async getPolicy(tx: Tx, id: string): Promise<Policy> {
    const r = await row<PolicyRow>(tx, sql`select id, name, object_api_name, scope_programme_id, age_field, age_days, criteria, action, anonymise_fields, is_active from retention_policy where id = ${id} and deleted_at is null`);
    if (!r) throw notFound('Retention policy not found');
    return toPolicy(r);
  }

  /** Dry run or live run of one policy. A live run is idempotent: deleted records are gone, anonymised ones are logged. */
  async execute(ctx: RequestContext, policyId: string, opts: { dryRun: boolean }): Promise<RetentionReport> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const policy = await this.getPolicy(tx, policyId);
      return this.runPolicy(tx, ctx, policy, opts.dryRun);
    });
  }

  private async runPolicy(tx: Tx, ctx: RequestContext, policy: Policy, dryRun: boolean): Promise<RetentionReport> {
    const idx = await this.metadata.index(ctx.tenantId, tx);
    const obj = idx.object(policy.object);
    if (!obj || RETENTION_PROTECTED_OBJECTS.has(policy.object)) throw badRequest(`Policy "${policy.name}" targets an unavailable object`);
    const cutoff = new Date(Date.now() - policy.ageDays * 86_400_000);
    const parts: Filter[] = [{ [policy.ageField]: { lt: cutoff.toISOString() } } as Filter];
    if (policy.criteria && Object.keys(policy.criteria).length) parts.push(policy.criteria);
    if (policy.programmeId) parts.push({ programmeId: { eq: policy.programmeId } } as Filter);
    const filter: Filter = { and: parts };

    const done = policy.action === 'ANONYMISE'
      ? new Set((await rows<{ record_id: string }>(tx, sql`select record_id from retention_log where policy_id = ${policy.id}`)).map((r) => r.record_id))
      : new Set<string>();

    const eligible: string[] = [];
    const held: { id: string; holds: string[] }[] = [];
    let matched = 0;
    let truncated = false;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.records.list(tx, ctx, policy.object, { filter, limit: PAGE, cursor, sort: 'id:asc', skipCount: true });
      for (const rec of page.data) {
        if (done.has(rec.id)) continue;
        matched++;
        const hs = await this.holds.heldBy(tx, policy.object, rec.id, (rec.programmeId as string | null) ?? null);
        if (hs.length) held.push({ id: rec.id, holds: hs.map((h) => h.id) });
        else eligible.push(rec.id);
      }
      if (!page.pageInfo.hasNextPage) break;
      if (matched >= SCAN_LIMIT) {
        truncated = true;
        break;
      }
      cursor = page.pageInfo.endCursor ?? undefined;
    }

    const report: RetentionReport = {
      policyId: policy.id, policyName: policy.name, object: policy.object, action: policy.action, dryRun, cutoff: cutoff.toISOString(),
      matched, heldCount: held.length, eligible: eligible.length, held: held.slice(0, 100), sampleIds: eligible.slice(0, 20), truncated,
      deleted: 0, anonymised: 0, failed: 0, certificateId: null,
    };
    if (dryRun) return report;

    const acted: string[] = [];
    for (const id of eligible.slice(0, ACT_LIMIT)) {
      try {
        await tx.transaction(async (sp) => {
          if (policy.action === 'DELETE') {
            await this.records.destroy(sp, ctx, policy.object, id);
          } else {
            const patch = buildAnonymisePatch(obj, policy.anonymiseFields);
            if (Object.keys(patch).length) await this.records.update(sp, ctx, policy.object, id, patch);
            await sp.execute(sql`insert into retention_log (tenant_id, policy_id, object, record_id, action) values (${ctx.tenantId}, ${policy.id}, ${policy.object}, ${id}, 'ANONYMISE') on conflict do nothing`);
          }
        });
        acted.push(id);
        if (policy.action === 'DELETE') report.deleted++;
        else report.anonymised++;
      } catch (e) {
        report.failed++;
        this.log.warn(`retention ${policy.id}: ${id} skipped: ${(e as Error).message}`);
      }
    }
    if (acted.length || report.heldCount) {
      const cert = await this.certs.issue(tx, ctx, 'retention_purge', `${policy.name} (${policy.object})`, {
        policyId: policy.id, policyName: policy.name, object: policy.object, action: policy.action, cutoff: report.cutoff,
        criteria: policy.criteria, programmeId: policy.programmeId, processed: acted.length, skippedByLegalHold: report.heldCount, failed: report.failed,
        recordIds: acted,
      });
      report.certificateId = cert.id;
    }
    await tx.execute(sql`update retention_policy set last_run_at = now(), last_run_summary = ${JSON.stringify({ ...report, held: undefined, sampleIds: undefined })}::jsonb where id = ${policy.id}`);
    return report;
  }

  /** Runs every active policy of every tenant that has not run today. Returns the number of policies executed. */
  async runDue(now = new Date()): Promise<number> {
    const tenants = await rows<{ id: string }>(this.dbs.db, sql`select id from tenant where status = 'active'`);
    let n = 0;
    for (const t of tenants) {
      const ctx = systemContext(t.id);
      try {
        n += await this.dbs.withTenantTx(ctx, async (tx) => {
          const policies = await this.listPolicies(tx, true);
          if (!policies.length) return 0;
          const last = await row<{ d: string | null }>(tx, sql`select to_char(last_retention_run, 'YYYY-MM-DD') as d from compliance_settings`);
          const today = now.toISOString().slice(0, 10);
          if (last?.d === today) return 0;
          for (const p of policies) {
            try {
              await tx.transaction((sp) => this.runPolicy(sp, ctx, p, false));
            } catch (e) {
              this.log.error(`policy ${p.id} failed: ${(e as Error).message}`);
            }
          }
          await tx.execute(sql`insert into compliance_settings (tenant_id, last_retention_run) values (${t.id}, ${today}::date) on conflict (tenant_id) do update set last_retention_run = excluded.last_retention_run`);
          return policies.length;
        });
      } catch (e) {
        this.log.error(`tenant ${t.id} retention failed: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** For the web list. */
  async policiesWithState(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await rows<{ id: string; last_run_at: string | null }>(tx, sql`select id, last_run_at from retention_policy where deleted_at is null`);
      return Object.fromEntries(r.map((x) => [x.id, x.last_run_at ? toIso(x.last_run_at) : null]));
    });
  }
}
