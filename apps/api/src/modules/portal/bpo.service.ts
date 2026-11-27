import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { conflict, notFound, parse, unprocessable } from '../../core/http/problem';
import { pgArray } from './pg';
import { portalDbContext, type PortalPrincipal } from './portal-auth';
import { BPO_PORTAL_PORT, type BpoPortalPort } from './ports';

type Section = 'slaDashboard' | 'reports' | 'tickets' | 'usageStatement' | 'pendingScripts' | 'recordings' | 'qaResults';
const NA = { data: null, meta: { available: false } } as const;
const NA_LIST = { data: [], meta: { available: false } } as const;

const decisionSchema = z.object({ decision: z.enum(['approved', 'rejected']), version: z.string().max(60).optional(), comment: z.string().trim().max(2000).optional() });

/** BPO client portal: every call is pinned to a programme the stakeholder was explicitly granted. */
@Injectable()
export class BpoPortalService {
  constructor(private readonly dbs: DbService, @Optional() @Inject(BPO_PORTAL_PORT) private readonly port?: BpoPortalPort) {}

  /** The programme must be one of the user's own; anything else looks like it does not exist. */
  private programme(p: PortalPrincipal, programmeId: string): string {
    if (!p.programmeIds.includes(programmeId)) throw notFound('Programme not found');
    return programmeId;
  }

  private can(section: Section): boolean {
    return typeof this.port?.[section] === 'function';
  }

  capabilities() {
    return {
      slaDashboard: this.can('slaDashboard'), reports: this.can('reports'), tickets: this.can('tickets'), usage: this.can('usageStatement'),
      scripts: this.can('pendingScripts'), recordings: this.can('recordings'), qa: this.can('qaResults'),
    };
  }

  async programmes(p: PortalPrincipal) {
    // RLS limits `programme` to the context's programmes; the explicit filter keeps it obvious.
    const r = await this.dbs.withTenantTx(portalDbContext(p), (tx) =>
      rows<{ id: string; name: string; slug: string }>(tx, sql`select id, name, slug from programme where id = any(${pgArray(p.programmeIds)}::uuid[]) order by name`));
    return r.map((x) => ({ id: x.id, name: x.name, slug: x.slug }));
  }

  async dashboard(p: PortalPrincipal, programmeId: string) {
    this.programme(p, programmeId);
    if (!this.port?.slaDashboard) return NA;
    return { data: await this.port.slaDashboard(p.tenantId, programmeId), meta: { available: true } };
  }

  async reports(p: PortalPrincipal, programmeId: string) {
    this.programme(p, programmeId);
    if (!this.port?.reports) return NA_LIST;
    return { data: await this.port.reports(p.tenantId, programmeId), meta: { available: true } };
  }

  /** One report as a file. Unknown kinds, periods and formats are a plain 404/400, never another programme's data. */
  async reportFile(p: PortalPrincipal, programmeId: string, kind: string, period: unknown, format: unknown) {
    this.programme(p, programmeId);
    const per = parse(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'), period, 'Period');
    const fmt = parse(z.enum(['csv', 'pdf']), format ?? 'csv', 'Format');
    if (!this.port?.reportFile) throw unprocessable('Reports are not available yet');
    const f = await this.port.reportFile(p.tenantId, programmeId, kind, per, fmt);
    if (!f) throw notFound('Report not found');
    return f;
  }

  async tickets(p: PortalPrincipal, programmeId: string, opts: { status?: string; limit?: number }) {
    this.programme(p, programmeId);
    if (!this.port?.tickets) return NA_LIST;
    return { data: await this.port.tickets(p.tenantId, programmeId, { status: opts.status, limit: Math.min(opts.limit ?? 50, 200) }), meta: { available: true } };
  }

  async usage(p: PortalPrincipal, programmeId: string, period: unknown) {
    this.programme(p, programmeId);
    const per = parse(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'), period, 'Period');
    if (!this.port?.usageStatement) return NA;
    return { data: await this.port.usageStatement(p.tenantId, programmeId, per), meta: { available: true } };
  }

  async scripts(p: PortalPrincipal, programmeId: string) {
    this.programme(p, programmeId);
    if (!this.port?.pendingScripts) return NA_LIST;
    const pending = await this.port.pendingScripts(p.tenantId, programmeId);
    const decided = await this.dbs.withTenantTx(portalDbContext(p), (tx) =>
      rows<{ script_id: string; version: string | null }>(tx, sql`select script_id, version from bpo_script_decision where programme_id = ${programmeId}`));
    const done = new Set(decided.map((d) => `${d.script_id}:${d.version ?? ''}`));
    return { data: pending.filter((s) => s.programmeId === programmeId && !done.has(`${s.id}:${s.version}`)), meta: { available: true } };
  }

  async decideScript(p: PortalPrincipal, programmeId: string, scriptId: string, input: unknown) {
    this.programme(p, programmeId);
    const body = parse(decisionSchema, input);
    if (!this.port?.pendingScripts) throw unprocessable('Script approval is not available yet');
    if (body.decision === 'rejected' && !body.comment) throw unprocessable('Say why the script is rejected', [{ field: 'comment', message: 'Required' }]);
    const pending = await this.port.pendingScripts(p.tenantId, programmeId);
    const script = pending.find((s) => s.id === scriptId && s.programmeId === programmeId);
    if (!script) throw notFound('Script not found');
    const version = body.version ?? script.version;
    const saved = await this.dbs.withTenantTx(portalDbContext(p), async (tx) => {
      if (await row(tx, sql`select 1 from bpo_script_decision where programme_id = ${programmeId} and script_id = ${scriptId} and version is not distinct from ${version}`)) throw conflict('This script version already has a decision');
      return row<{ id: string; created_at: string }>(tx, sql`insert into bpo_script_decision (tenant_id, programme_id, script_id, version, decision, comment, decided_by)
        values (${p.tenantId}, ${programmeId}, ${scriptId}, ${version}, ${body.decision}, ${body.comment ?? null}, ${p.portalUserId}) returning id, created_at`);
    });
    await this.port.scriptDecided?.(p.tenantId, programmeId, scriptId, body.decision, body.comment ?? null, p.portalUserId);
    return { id: saved!.id, scriptId, decision: body.decision, decidedAt: toIso(saved!.created_at) };
  }

  async recordings(p: PortalPrincipal, programmeId: string, limit?: number) {
    this.programme(p, programmeId);
    if (!this.port?.recordings) return NA_LIST;
    return { data: await this.port.recordings(p.tenantId, programmeId, { limit: Math.min(limit ?? 50, 200) }), meta: { available: true } };
  }

  async recordingUrl(p: PortalPrincipal, programmeId: string, recordingId: string) {
    this.programme(p, programmeId);
    if (!this.port?.recordingUrl) throw unprocessable('Recordings are not available yet');
    const url = await this.port.recordingUrl(p.tenantId, programmeId, recordingId, p.portalUserId);
    if (!url) throw notFound('Recording not found');
    return { url };
  }

  async qa(p: PortalPrincipal, programmeId: string, limit?: number) {
    this.programme(p, programmeId);
    if (!this.port?.qaResults) return NA_LIST;
    return { data: await this.port.qaResults(p.tenantId, programmeId, { limit: Math.min(limit ?? 50, 200) }), meta: { available: true } };
  }
}
