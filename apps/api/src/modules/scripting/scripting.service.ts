import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, unprocessable, type FieldError } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { type CallRow } from '../telephony/calls.service';
import { ScreenPopService } from '../telephony/screen-pop.service';
import { chooseBranch, pickVariant, renderTemplate, ScriptGraph, validateGraph, type ScriptGraphT, type ScriptNodeT } from './graph';

type ScriptRow = {
  id: string; programme_id: string | null; name: string; description: string | null; campaign: string | null; active: boolean; created_at: string;
  queue: string | null; direction: 'INBOUND' | 'OUTBOUND' | 'BOTH' | null; updated_by_name: string | null; updated_at: string;
  client_approval_required: boolean; client_approval_status: string; client_approval_version: number | null; client_approval_submitted_at: string | null;
  client_approval_decided_at: string | null; client_approval_comment: string | null;
};

export type ClientApproval = { required: boolean; status: string; version: number | null; submittedAt: string | null; decidedAt: string | null; comment: string | null };
const approvalOf = (r: ScriptRow): ClientApproval => ({
  required: r.client_approval_required, status: r.client_approval_status, version: r.client_approval_version,
  submittedAt: r.client_approval_submitted_at ? toIso(r.client_approval_submitted_at) : null, decidedAt: r.client_approval_decided_at ? toIso(r.client_approval_decided_at) : null, comment: r.client_approval_comment,
});
type VersionRow = { id: string; script_id: string; version: number; variant: string; weight: number; status: string; graph: ScriptGraphT; published_at: string | null; updated_at: string };

/** Pure: language coverage of a script graph. The base language is always 100%; a translation counts the steps that carry text. */
export function languageCoverage(graph: ScriptGraphT | null | undefined): { code: string; pct: number }[] {
  if (!graph) return [];
  const texty = graph.nodes.filter((n) => n.type === 'form' || ('text' in n && typeof n.text === 'string' && n.text.length > 0));
  const out = [{ code: 'en', pct: 100 }];
  for (const [code, map] of Object.entries(graph.translations ?? {})) {
    const done = texty.filter((n) => (map[n.id] ?? '').trim().length > 0).length;
    out.push({ code, pct: texty.length ? Math.round((done / texty.length) * 100) : 0 });
  }
  return out;
}
type RunRow = {
  id: string; call_id: string | null; script_version_id: string; member_id: string | null; current_node: string | null; path: string[]; answers: Record<string, string>;
  acknowledged: string[]; completed: boolean;
};

export type RunView = { runId: string; versionId: string; completed: boolean; node: (ScriptNodeT & { renderedText?: string }) | null; path: string[]; answers: Record<string, string> };

const MAX_STEPS = 500;
const LINK: Record<string, keyof CallRow> = { person: 'person_id', company: 'company_id', opportunity: 'opportunity_id', lead: 'lead_id', ticket: 'ticket_id' };

@Injectable()
export class ScriptingService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly records: RecordsService,
    private readonly screenPop: ScreenPopService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    // The programme script travels in the screen-pop so the runner opens with the call.
    this.screenPop.registerContributor('script', async (ctx, call) => {
      const r = await this.db.withTenantTx(ctx, (tx) => this.resolveFor(tx, call.id, call.programme_id, call.campaign));
      return r ? { scriptId: r.script.id, versionId: r.version.id, name: r.script.name, variant: r.version.variant } : null;
    });
  }

  private assertEdit(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.SCRIPT_PUBLISH);
  }

  // ---- scripts and versions -------------------------------------------------------------------------------------------

  async list(ctx: RequestContext, status?: string) {
    type ListRow = ScriptRow & {
      published: number; drafts: number; live_version: number | null; latest_version: number | null; latest_status: string | null; latest_graph: ScriptGraphT | null;
      runs30: number; completed30: number; edited_at: string;
    };
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<ListRow>(tx, sql`
      select s.*,
        (select count(*)::int from call_script_version v where v.script_id = s.id and v.status = 'PUBLISHED') as published,
        (select count(*)::int from call_script_version v where v.script_id = s.id and v.status = 'DRAFT') as drafts,
        (select max(v.version) from call_script_version v where v.script_id = s.id and v.status = 'PUBLISHED') as live_version,
        (select v.version from call_script_version v where v.script_id = s.id order by v.version desc limit 1) as latest_version,
        (select v.status from call_script_version v where v.script_id = s.id order by v.version desc limit 1) as latest_status,
        (select v.graph from call_script_version v where v.script_id = s.id order by v.version desc limit 1) as latest_graph,
        (select count(*)::int from script_run r join call_script_version v on v.id = r.script_version_id where v.script_id = s.id and r.started_at > now() - interval '30 days') as runs30,
        (select count(*)::int from script_run r join call_script_version v on v.id = r.script_version_id where v.script_id = s.id and r.started_at > now() - interval '30 days' and r.completed) as completed30,
        greatest(s.updated_at, coalesce((select max(v.updated_at) from call_script_version v where v.script_id = s.id), s.updated_at)) as edited_at
      from call_script s ${status === 'DRAFT' ? sql`where exists (select 1 from call_script_version v where v.script_id = s.id and v.status = 'DRAFT')` : sql``} order by s.name`));
    return rs.map((r) => ({
      id: r.id, name: r.name, description: r.description, campaign: r.campaign, queue: r.queue, direction: r.direction, programmeId: r.programme_id, active: r.active,
      publishedVersions: r.published, draftVersions: r.drafts, clientApproval: approvalOf(r),
      liveVersion: r.live_version, latestVersion: r.latest_version,
      hasUnpublishedChanges: r.live_version !== null && r.latest_status === 'DRAFT', draftOnly: r.live_version === null && r.latest_version !== null,
      steps: r.latest_graph?.nodes?.length ?? 0, languages: languageCoverage(r.latest_graph),
      calls30d: r.runs30, completedPct: r.runs30 ? Math.round((r.completed30 / r.runs30) * 100) : null,
      editedBy: r.updated_by_name, editedAt: toIso(r.edited_at),
    }));
  }

  async create(ctx: RequestContext, input: { name: string; description?: string | null; campaign?: string | null; queue?: string | null; direction?: 'INBOUND' | 'OUTBOUND' | 'BOTH' | null; programmeId?: string | null }) {
    this.assertEdit(ctx);
    const r = await this.db.withTenantTx(ctx, (tx) => row<ScriptRow>(tx, sql`insert into call_script (tenant_id, programme_id, name, description, campaign, queue, direction, updated_by_name)
      values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.name}, ${input.description ?? null}, ${input.campaign ?? null}, ${input.queue ?? null}, ${input.direction ?? null}, ${ctx.userName ?? null}) returning *`));
    return { id: r!.id, name: r!.name };
  }

  async update(ctx: RequestContext, id: string, patch: { name?: string; description?: string | null; campaign?: string | null; queue?: string | null; direction?: 'INBOUND' | 'OUTBOUND' | 'BOTH' | null; active?: boolean }) {
    this.assertEdit(ctx);
    const r = await this.db.withTenantTx(ctx, (tx) => row<ScriptRow>(tx, sql`update call_script set name = coalesce(${patch.name ?? null}, name),
      description = ${patch.description === undefined ? sql`description` : patch.description}, campaign = ${patch.campaign === undefined ? sql`campaign` : patch.campaign},
      queue = ${patch.queue === undefined ? sql`queue` : patch.queue}, direction = ${patch.direction === undefined ? sql`direction` : patch.direction},
      active = coalesce(${patch.active ?? null}, active), updated_at = now(), updated_by_name = ${ctx.userName ?? null} where id = ${id} returning *`));
    if (!r) throw notFound('Script not found');
    return { id: r.id, name: r.name, active: r.active };
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.assertEdit(ctx);
    const r = await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`delete from call_script where id = ${id} returning id`));
    if (!r.length) throw notFound('Script not found');
  }

  async get(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<ScriptRow>(tx, sql`select * from call_script where id = ${id}`);
      if (!s) throw notFound('Script not found');
      const vs = await rows<VersionRow>(tx, sql`select * from call_script_version where script_id = ${id} order by version desc`);
      return {
        id: s.id, name: s.name, description: s.description, campaign: s.campaign, queue: s.queue, direction: s.direction, programmeId: s.programme_id, active: s.active, clientApproval: approvalOf(s),
        editedBy: s.updated_by_name, editedAt: toIso(s.updated_at),
        versions: vs.map((v) => ({ id: v.id, version: v.version, variant: v.variant, weight: v.weight, status: v.status, graph: v.graph, publishedAt: v.published_at ? toIso(v.published_at) : null, updatedAt: toIso(v.updated_at) })),
      };
    });
  }

  private parseGraph(graph: unknown): ScriptGraphT {
    const p = ScriptGraph.safeParse(graph);
    if (!p.success) throw unprocessable('Invalid script', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    return p.data;
  }

  async createVersion(ctx: RequestContext, scriptId: string, input: { graph: unknown; variant?: string; weight?: number }) {
    this.assertEdit(ctx);
    const graph = this.parseGraph(input.graph);
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from call_script where id = ${scriptId} for update`))) throw notFound('Script not found');
      const n = (await row<{ n: number }>(tx, sql`select coalesce(max(version), 0) + 1 as n from call_script_version where script_id = ${scriptId}`))!.n;
      const v = await row<VersionRow>(tx, sql`insert into call_script_version (tenant_id, script_id, version, variant, weight, graph)
        values (${ctx.tenantId}, ${scriptId}, ${n}, ${input.variant ?? 'A'}, ${input.weight ?? 100}, ${JSON.stringify(graph)}::jsonb) returning *`);
      await tx.execute(sql`update call_script set updated_at = now(), updated_by_name = ${ctx.userName ?? null} where id = ${scriptId}`);
      return { id: v!.id, version: v!.version, variant: v!.variant, status: v!.status };
    });
  }

  async updateVersion(ctx: RequestContext, versionId: string, input: { graph?: unknown; variant?: string; weight?: number }) {
    this.assertEdit(ctx);
    const graph = input.graph === undefined ? undefined : this.parseGraph(input.graph);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<VersionRow>(tx, sql`select * from call_script_version where id = ${versionId} for update`);
      if (!cur) throw notFound('Version not found');
      if (cur.status !== 'DRAFT') throw conflict('Only a draft can be edited; create a new version instead');
      await tx.execute(sql`update call_script_version set graph = ${JSON.stringify(graph ?? cur.graph)}::jsonb, variant = ${input.variant ?? cur.variant}, weight = ${input.weight ?? cur.weight}, updated_at = now() where id = ${versionId}`);
      await tx.execute(sql`update call_script set updated_at = now(), updated_by_name = ${ctx.userName ?? null} where id = ${cur.script_id}`);
      return { id: versionId };
    });
  }

  /** Publishing a version retires the live version of the same variant label; other variants keep running (A/B). */
  async publish(ctx: RequestContext, versionId: string) {
    this.assertEdit(ctx);
    return this.db.withTenantTx(ctx, async (tx) => {
      const v = await row<VersionRow>(tx, sql`select * from call_script_version where id = ${versionId} for update`);
      if (!v) throw notFound('Version not found');
      if (v.status !== 'DRAFT') throw conflict('Only a draft can be published');
      const owner = await row<ScriptRow>(tx, sql`select * from call_script where id = ${v.script_id}`);
      // A script the client must approve goes live only for the version they approved.
      if (owner?.client_approval_required && !(owner.client_approval_status === 'approved' && owner.client_approval_version === v.version)) throw conflict('The client has not approved this version yet');
      const issues = validateGraph(this.parseGraph(v.graph));
      if (issues.length) throw unprocessable('The script has problems that must be fixed before publishing', issues.map((i): FieldError => ({ field: i.node ?? 'script', message: i.message })));
      await tx.execute(sql`update call_script_version set status = 'ARCHIVED' where script_id = ${v.script_id} and variant = ${v.variant} and status = 'PUBLISHED'`);
      await tx.execute(sql`update call_script_version set status = 'PUBLISHED', published_at = now(), published_by = ${ctx.memberId} where id = ${versionId}`);
      return { id: versionId, status: 'PUBLISHED' };
    });
  }

  async archive(ctx: RequestContext, versionId: string) {
    this.assertEdit(ctx);
    const r = await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`update call_script_version set status = 'ARCHIVED' where id = ${versionId} returning id`));
    if (!r.length) throw notFound('Version not found');
    return { id: versionId, status: 'ARCHIVED' };
  }

  // ---- client approval (BPO portal) -----------------------------------------------------------------------------------

  /** Marks a script as needing the programme client's approval and puts a version in front of them. Defaults to the latest version. */
  async requestClientApproval(ctx: RequestContext, scriptId: string, versionId?: string) {
    this.assertEdit(ctx);
    const out = await this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<ScriptRow>(tx, sql`select * from call_script where id = ${scriptId} for update`);
      if (!s) throw notFound('Script not found');
      if (!s.programme_id) throw unprocessable('Only a programme script can be sent to a client');
      const v = versionId
        ? await row<VersionRow>(tx, sql`select * from call_script_version where id = ${versionId} and script_id = ${scriptId}`)
        : await row<VersionRow>(tx, sql`select * from call_script_version where script_id = ${scriptId} order by version desc limit 1`);
      if (!v) throw notFound('Version not found');
      // The portal keeps one decision per script version, so a decided version cannot be asked again: change the script and save a new version.
      if (['approved', 'rejected'].includes(s.client_approval_status) && s.client_approval_version === v.version) throw conflict('The client already decided on this version; create a new version to ask again');
      await tx.execute(sql`update call_script set client_approval_required = true, client_approval_status = 'pending', client_approval_version = ${v.version}, client_approval_submitted_at = now(),
        client_approval_decided_at = null, client_approval_comment = null, client_approval_decided_by = null, updated_at = now() where id = ${scriptId}`);
      return { id: scriptId, status: 'pending', version: v.version, programmeId: s.programme_id };
    });
    await this.audit.log(ctx, 'script.client_approval_requested', { object: 'script', recordId: scriptId, payload: { version: out.version, programmeId: out.programmeId } });
    return { id: out.id, status: out.status, version: out.version };
  }

  /** Stops requiring client approval; no stale pending request is left on the portal. */
  async clearClientApproval(ctx: RequestContext, scriptId: string) {
    this.assertEdit(ctx);
    const r = await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`update call_script set client_approval_required = false, client_approval_status = 'none', client_approval_version = null,
      client_approval_submitted_at = null, client_approval_decided_at = null, client_approval_comment = null, client_approval_decided_by = null, updated_at = now() where id = ${scriptId} returning id`));
    if (!r.length) throw notFound('Script not found');
    await this.audit.log(ctx, 'script.client_approval_cleared', { object: 'script', recordId: scriptId });
    return { id: scriptId, status: 'none' };
  }

  /** Scripts waiting for this programme's client. The version shown is the one that was submitted. */
  async pendingForProgramme(tenantId: string, programmeId: string) {
    const rs = await this.db.withTenantTx(systemContext(tenantId), (tx) => rows<ScriptRow>(tx, sql`select * from call_script
      where programme_id = ${programmeId} and client_approval_required and client_approval_status = 'pending' order by client_approval_submitted_at`));
    return rs.map((r) => ({ id: r.id, name: r.name, version: String(r.client_approval_version ?? ''), programmeId, submittedAt: toIso(r.client_approval_submitted_at ?? r.created_at), summary: r.description }));
  }

  /** Stores the client's decision on the script (only while still pending, and only on that programme) and audits it. */
  async applyClientDecision(tenantId: string, programmeId: string, scriptId: string, decision: 'approved' | 'rejected', comment: string | null, portalUserId?: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(scriptId)) return false;
    const r = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<{ id: string; client_approval_version: number | null }>(tx, sql`update call_script set client_approval_status = ${decision},
      client_approval_decided_at = now(), client_approval_comment = ${comment}, client_approval_decided_by = ${portalUserId ?? null}, updated_at = now()
      where id = ${scriptId} and programme_id = ${programmeId} and client_approval_required and client_approval_status = 'pending' returning id, client_approval_version`));
    if (!r) return false;
    await this.audit.log({ tenantId, actor: { type: 'portal_user', id: portalUserId ?? 'unknown' } }, 'script.client_decision', { object: 'script', recordId: scriptId, payload: { decision, version: r.client_approval_version, comment, programmeId } });
    return true;
  }

  // ---- resolution -----------------------------------------------------------------------------------------------------

  /** Best script for a call: campaign match, then programme, then tenant-wide; A/B variant fixed per call. */
  async resolveFor(tx: Tx, callId: string, programmeId: string | null, campaign: string | null) {
    const s = await row<ScriptRow>(tx, sql`select s.* from call_script s where s.active and (s.campaign is null or s.campaign = ${campaign}) and (s.programme_id is null or s.programme_id = ${programmeId}::uuid)
      and exists (select 1 from call_script_version v where v.script_id = s.id and v.status = 'PUBLISHED')
      order by (s.campaign is not null and s.campaign = ${campaign}) desc, (s.programme_id is not null) desc, s.created_at limit 1`);
    if (!s) return null;
    const vs = await rows<VersionRow>(tx, sql`select * from call_script_version where script_id = ${s.id} and status = 'PUBLISHED' order by variant`);
    const version = pickVariant(vs, callId);
    return version ? { script: s, version } : null;
  }

  async forCall(ctx: RequestContext, callId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<CallRow>(tx, sql`select * from call_record where id = ${callId} and deleted_at is null`);
      if (!call) throw notFound('Call not found');
      const r = await this.resolveFor(tx, callId, call.programme_id, call.campaign);
      return r ? { scriptId: r.script.id, versionId: r.version.id, name: r.script.name, variant: r.version.variant } : null;
    });
  }

  async stats(ctx: RequestContext, scriptId: string) {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<{ variant: string; version: number; started: number; completed: number }>(tx, sql`
      select v.variant, v.version, count(r.id)::int as started, count(r.id) filter (where r.completed)::int as completed
      from call_script_version v left join script_run r on r.script_version_id = v.id where v.script_id = ${scriptId} group by v.id order by v.version`));
    return rs.map((r) => ({ ...r, completionRate: r.started ? Math.round((r.completed / r.started) * 100) : null }));
  }

  // ---- runner ---------------------------------------------------------------------------------------------------------

  private async variables(tx: Tx, ctx: RequestContext, run: RunRow): Promise<Record<string, unknown>> {
    const vars: Record<string, unknown> = { answers: run.answers, ...run.answers };
    const call = run.call_id ? await row<CallRow>(tx, sql`select * from call_record where id = ${run.call_id}`) : undefined;
    if (call) {
      vars.call = { number: call.direction === 'INBOUND' ? call.from_number : call.to_number, direction: call.direction.toLowerCase(), campaign: call.campaign, queue: call.campaign ?? '' };
      if (call.person_id) {
        const p = await row<{ name: { firstName?: string; lastName?: string }; emails: { primaryEmail?: string } | null; phones: { primaryPhoneNumber?: string } | null; job_title: string | null; city: string | null }>(tx, sql`select name, emails, phones, job_title, city from person where id = ${call.person_id}`);
        if (p) vars.customer = { first: p.name?.firstName ?? '', last: p.name?.lastName ?? '', name: [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' '), phone: p.phones?.primaryPhoneNumber ?? '', email: p.emails?.primaryEmail ?? '' };
        if (p) vars.contact = { firstName: p.name?.firstName ?? '', lastName: p.name?.lastName ?? '', name: [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' '), email: p.emails?.primaryEmail ?? '', phone: p.phones?.primaryPhoneNumber ?? '', jobTitle: p.job_title ?? '', city: p.city ?? '' };
      }
      if (call.company_id) {
        const c = await row<{ name: string }>(tx, sql`select name from company where id = ${call.company_id}`);
        if (c) { vars.account = { name: c.name }; vars.company = { name: c.name }; }
      }
    }
    vars.agent = { name: ctx.userName ?? '', first: (ctx.userName ?? '').split(' ')[0] ?? '' };
    if (!vars.company) vars.company = { name: '' };
    return vars;
  }

  private view(run: RunRow, graph: ScriptGraphT, vars: Record<string, unknown>): RunView {
    const n = run.current_node ? graph.nodes.find((x) => x.id === run.current_node) : undefined;
    let node: RunView['node'] = null;
    if (n) {
      node = { ...n } as ScriptNodeT & { renderedText?: string };
      if ('text' in n && n.text) node.renderedText = renderTemplate(n.text, vars);
    }
    return { runId: run.id, versionId: run.script_version_id, completed: run.completed, node, path: run.path, answers: run.answers };
  }

  /** Moves past branch nodes (no agent input) and marks the run complete on reaching an end node. */
  private settle(run: RunRow, graph: ScriptGraphT, vars: Record<string, unknown>, target: string | undefined): void {
    let cur = target;
    for (let i = 0; i < MAX_STEPS && cur; i++) {
      const n = graph.nodes.find((x) => x.id === cur);
      if (!n) break;
      if (n.type !== 'branch') {
        run.current_node = n.id;
        run.path.push(n.id);
        if (n.type === 'end' || n.type === 'transfer') run.completed = true;
        return;
      }
      cur = chooseBranch(n, vars);
    }
    // Ran out of road (a branch with no default, or a loop): finish rather than strand the agent.
    run.current_node = null;
    run.completed = true;
  }

  async start(ctx: RequestContext, input: { versionId?: string; scriptId?: string; callId?: string }): Promise<RunView> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const call = input.callId ? await row<CallRow>(tx, sql`select * from call_record where id = ${input.callId} and deleted_at is null`) : undefined;
      if (input.callId && !call) throw notFound('Call not found');
      let version: VersionRow | undefined;
      if (input.versionId) {
        version = await row<VersionRow>(tx, sql`select * from call_script_version where id = ${input.versionId}`);
        if (version && version.status !== 'PUBLISHED' && !this.permissions.hasFlag(ctx, PermissionFlag.SCRIPT_PUBLISH)) version = undefined; // drafts may only be previewed by editors
      } else if (input.scriptId) {
        const vs = await rows<VersionRow>(tx, sql`select * from call_script_version where script_id = ${input.scriptId} and status = 'PUBLISHED'`);
        version = pickVariant(vs, input.callId ?? ctx.memberId ?? ctx.userId);
      } else if (call) {
        version = (await this.resolveFor(tx, call.id, call.programme_id, call.campaign))?.version;
      } else throw badRequest('Give a versionId, a scriptId or a callId');
      if (!version) throw notFound('No published script found');
      // One run per call and version: reopening the panel resumes where the agent was.
      const existing = input.callId ? await row<RunRow>(tx, sql`select * from script_run where call_id = ${input.callId} and script_version_id = ${version.id} order by started_at desc limit 1`) : undefined;
      const graph = this.parseGraph(version.graph);
      if (existing) return this.view(existing, graph, await this.variables(tx, ctx, existing));
      const run: RunRow = { id: '', call_id: input.callId ?? null, script_version_id: version.id, member_id: ctx.memberId, current_node: null, path: [], answers: {}, acknowledged: [], completed: false };
      const vars = await this.variables(tx, ctx, run);
      this.settle(run, graph, vars, graph.start);
      const r = await row<{ id: string }>(tx, sql`insert into script_run (tenant_id, call_id, script_version_id, member_id, current_node, path, answers, acknowledged, completed, completed_at)
        values (${ctx.tenantId}, ${run.call_id}, ${version.id}, ${ctx.memberId}, ${run.current_node}, ${JSON.stringify(run.path)}::jsonb, '{}'::jsonb, '[]'::jsonb, ${run.completed}, ${run.completed ? sql`now()` : null}) returning id`);
      run.id = r!.id;
      return this.view(run, graph, vars);
    });
  }

  async getRun(ctx: RequestContext, runId: string): Promise<RunView> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const run = await row<RunRow>(tx, sql`select * from script_run where id = ${runId}`);
      if (!run) throw notFound('Script run not found');
      const v = (await row<VersionRow>(tx, sql`select * from call_script_version where id = ${run.script_version_id}`))!;
      return this.view(run, this.parseGraph(v.graph), await this.variables(tx, ctx, run));
    });
  }

  /** Completes the current step with the agent's input, then moves on. Compliance statements cannot be skipped. */
  async advance(ctx: RequestContext, runId: string, input: { answer?: string; acknowledged?: boolean; fields?: Record<string, unknown> }): Promise<RunView> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const run = await row<RunRow>(tx, sql`select * from script_run where id = ${runId} for update`);
      if (!run) throw notFound('Script run not found');
      if (run.completed) throw conflict('This script run is already complete');
      const v = (await row<VersionRow>(tx, sql`select * from call_script_version where id = ${run.script_version_id}`))!;
      const graph = this.parseGraph(v.graph);
      const node = graph.nodes.find((n) => n.id === run.current_node);
      if (!node) throw conflict('The script run has no current step');
      let target: string | undefined;
      switch (node.type) {
        case 'say': target = node.next; break;
        case 'compliance':
          if (input.acknowledged !== true) throw unprocessable('This statement must be read and acknowledged before continuing', [{ field: 'acknowledged', message: 'Required' }]);
          run.acknowledged.push(node.id);
          target = node.next;
          break;
        case 'question': {
          let a = input.answer?.trim();
          if (node.answerType === 'yesno' && a) a = /^(y|yes|true|1)$/i.test(a) ? 'yes' : /^(n|no|false|0)$/i.test(a) ? 'no' : a;
          if (!a && node.required) throw unprocessable('An answer is required', [{ field: 'answer', message: 'Required' }]);
          if (a && node.answerType === 'choice' && !node.options?.includes(a)) throw unprocessable('Choose one of the listed options', [{ field: 'answer', message: 'Not an option' }]);
          if (a && node.answerType === 'yesno' && a !== 'yes' && a !== 'no') throw unprocessable('Answer yes or no', [{ field: 'answer', message: 'Not yes or no' }]);
          if (a) run.answers[node.variable] = a;
          target = node.next;
          break;
        }
        case 'form': {
          const errs: FieldError[] = [];
          for (const f of node.fields) if (f.required && (input.fields?.[`${f.object}.${f.field}`] ?? '') === '') errs.push({ field: `${f.object}.${f.field}`, message: 'Required' });
          if (errs.length) throw unprocessable('Fill in the required fields', errs);
          await this.writeForm(tx, ctx, run, node, input.fields ?? {});
          target = node.next;
          break;
        }
        case 'consent': {
          const a = (input.answer ?? '').trim().toLowerCase();
          if (a !== 'yes' && a !== 'no') throw unprocessable('Record whether the caller consented', [{ field: 'answer', message: 'Yes or no' }]);
          run.answers[node.id] = a;
          target = node.next;
          break;
        }
        case 'callback': target = node.next; break;
        default: throw conflict('This step cannot be advanced');
      }
      const vars = await this.variables(tx, ctx, run);
      this.settle(run, graph, vars, target);
      await tx.execute(sql`update script_run set current_node = ${run.current_node}, path = ${JSON.stringify(run.path)}::jsonb, answers = ${JSON.stringify(run.answers)}::jsonb,
        acknowledged = ${JSON.stringify(run.acknowledged)}::jsonb, completed = ${run.completed}, completed_at = ${run.completed ? sql`now()` : null} where id = ${runId}`);
      return this.view(run, graph, vars);
    });
  }

  private async writeForm(tx: Tx, ctx: RequestContext, run: RunRow, node: Extract<ScriptNodeT, { type: 'form' }>, values: Record<string, unknown>): Promise<void> {
    const call = run.call_id ? await row<CallRow>(tx, sql`select * from call_record where id = ${run.call_id}`) : undefined;
    const byObject = new Map<string, Record<string, unknown>>();
    for (const f of node.fields) {
      const v = values[`${f.object}.${f.field}`];
      if (v === undefined || v === '') continue;
      byObject.set(f.object, { ...byObject.get(f.object), [f.field]: v });
    }
    for (const [object, patch] of byObject) {
      const id = call?.[LINK[object]!] as string | null | undefined;
      if (!id) throw unprocessable(`This call is not linked to a ${object}, so its fields cannot be saved`, [{ field: object, message: 'Not linked' }]);
      await this.records.update(tx, ctx, object, id, patch);
    }
  }
}
