import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppManifest } from '@kasuwa/shared';
import { DbService, rows } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { FunctionService, type InstallationRow } from './function.service';

/** Five-field cron matcher: `*`, `n`, `a-b`, `a,b`, and `/step`. Day-of-week 0 or 7 is Sunday. */
export function cronMatches(expr: string, d: Date): boolean {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return false;
  const vals = [d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCDay()];
  const ranges: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  return f.every((field, i) => {
    const [lo, hi] = ranges[i]!;
    return field.split(',').some((part) => {
      const [rangePart = '*', stepPart] = part.split('/');
      const step = stepPart ? Number(stepPart) : 1;
      if (!Number.isInteger(step) || step < 1) return false;
      let a = lo, b = hi;
      if (rangePart !== '*') {
        const [x, y] = rangePart.split('-');
        a = Number(x);
        b = y === undefined ? (stepPart ? hi : a) : Number(y);
        if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
      }
      const v = vals[i]!;
      const candidates = i === 4 && v === 0 ? [0, 7] : [v];
      return candidates.some((c) => c >= a && c <= b && (c - a) % step === 0);
    });
  });
}

/** `*` wildcards in event names: `record.*` matches `record.created`. */
export function eventMatches(pattern: string, event: string): boolean {
  const [pa, pb] = pattern.split('.');
  const [ea, eb] = event.split('.');
  return (pa === '*' || pa === ea) && (pb === '*' || pb === eb);
}

type InstalledRow = InstallationRow;

/** Fans platform events out to the functions that subscribed to them in their manifests. */
@Injectable()
export class TriggerService {
  private readonly log = new Logger('AppTriggers');

  constructor(private readonly db: DbService, private readonly functions: FunctionService) {}

  private async installed(ctx: RequestContext): Promise<InstalledRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<InstalledRow>(tx, sql`select id, tenant_id, registration_id, slug, version, status, manifest, role_id from app_installation where status = 'installed'`));
  }

  /** Called by the event subscriber for every record event in a tenant. Failures are logged, never thrown. */
  async dispatchRecordEvent(tenantId: string, event: { type: string; object: string; recordId: string; payload?: { before?: unknown; after?: unknown; changedFields?: string[] } }): Promise<number> {
    const ctx = systemContext(tenantId);
    let fired = 0;
    for (const inst of await this.installed(ctx)) {
      for (const fn of ((inst.manifest as AppManifest | null)?.logicFunctions ?? [])) {
        for (const t of fn.triggers) {
          if (t.type !== 'recordEvent' || !eventMatches(t.event, event.type) || (t.object && t.object !== event.object)) continue;
          if (t.fields?.length && event.payload?.changedFields && !t.fields.some((f) => event.payload!.changedFields!.includes(f))) continue;
          fired++;
          await this.functions.invoke(ctx, inst, fn.name, {
            trigger: 'recordEvent',
            payload: { event: event.type, object: event.object, recordId: event.recordId, ...event.payload },
          }).catch((e) => this.log.warn(`${inst.slug}.${fn.name}: ${(e as Error).message}`));
        }
      }
    }
    return fired;
  }

  /** Runs cron triggers due at `at` (minute resolution) for one tenant. The scheduler calls this per tenant each minute. */
  async tickCron(tenantId: string, at: Date): Promise<number> {
    const ctx = systemContext(tenantId);
    let fired = 0;
    for (const inst of await this.installed(ctx)) {
      for (const fn of ((inst.manifest as AppManifest | null)?.logicFunctions ?? [])) {
        for (const t of fn.triggers) {
          if (t.type !== 'cron' || !cronMatches(t.schedule, at)) continue;
          fired++;
          await this.functions.invoke(ctx, inst, fn.name, { trigger: 'cron', payload: { scheduledFor: at.toISOString() } })
            .catch((e) => this.log.warn(`${inst.slug}.${fn.name}: ${(e as Error).message}`));
        }
      }
    }
    return fired;
  }

  /** Tenants with at least one installed app that declares a cron trigger (owner pool: cross-tenant by design). */
  async tenantsWithCron(): Promise<string[]> {
    const r = await this.db.ownerDb.execute(sql`select distinct tenant_id from app_installation
      where status = 'installed' and jsonb_path_exists(manifest, '$.logicFunctions[*].triggers[*] ? (@.type == "cron")')`);
    return (r.rows as { tenant_id: string }[]).map((x) => x.tenant_id);
  }

  /** Finds the function that serves an HTTP trigger. */
  matchHttp(manifest: AppManifest, method: string, path: string): { fnName: string; isAuthRequired: boolean } | null {
    const norm = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p) || '/';
    for (const fn of manifest.logicFunctions) {
      for (const t of fn.triggers) {
        if (t.type === 'http' && t.method === method.toUpperCase() && norm(t.path) === norm(path)) return { fnName: fn.name, isAuthRequired: t.isAuthRequired };
      }
    }
    return null;
  }
}
