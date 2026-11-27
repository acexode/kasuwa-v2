import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { notFound, unprocessable, type FieldError } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { TasksService } from '../activities/tasks.service';
import { CallsService, type CallRow } from '../telephony/calls.service';
import { ConnectionsService } from '../telephony/connections.service';
import type { CallProviderEvent } from '../telephony/provider';

export const LINK_TARGETS = ['call', 'person', 'company', 'opportunity', 'lead', 'ticket'] as const;
type LinkTarget = (typeof LINK_TARGETS)[number];

/** A required field is `notes` or `<target>.<field>`, e.g. `opportunity.stage`. */
const requiredField = z.string().regex(/^(notes|(call|person|company|opportunity|lead|ticket)\.[A-Za-z][A-Za-z0-9]*)$/);
const mappingRule = z.object({
  target: z.enum(['person', 'company', 'opportunity', 'lead', 'ticket']),
  field: z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/),
  /** A literal, or the token `$now` for the current time. */
  value: z.unknown(),
});

export const NodeInput = z.object({
  code: z.string().min(1).max(60).regex(/^[A-Za-z0-9_.-]+$/),
  label: z.string().min(1).max(120),
  parentCode: z.string().nullable().optional(),
  position: z.number().int().min(0).optional(),
  wrapupSeconds: z.number().int().min(0).max(3600).default(0),
  requiredFields: z.array(requiredField).default([]),
  mapping: z.array(mappingRule).default([]),
  callback: z.boolean().default(false),
  externalCode: z.string().max(60).nullable().optional(),
  category: z.string().max(40).nullable().optional(),
});
export type NodeInputT = z.infer<typeof NodeInput>;

export const RecordInput = z.object({
  code: z.string().min(1),
  notes: z.string().max(5000).optional(),
  /** Values for the disposition's required fields, keyed like the field (`opportunity.stage`). */
  fields: z.record(z.string(), z.unknown()).default({}),
  callbackAt: z.string().datetime({ offset: true }).optional(),
});

type NodeRow = {
  id: string; tree_id: string; parent_id: string | null; code: string; label: string; position: number; wrapup_seconds: number;
  required_fields: string[]; mapping: z.infer<typeof mappingRule>[]; callback: boolean; external_code: string | null; category: string | null;
};
type TreeRow = { id: string; programme_id: string | null; name: string; campaign: string | null };

export type DispositionNode = {
  id: string; code: string; label: string; position: number; wrapupSeconds: number; requiredFields: string[]; mapping: z.infer<typeof mappingRule>[];
  callback: boolean; externalCode: string | null; category: string | null; children: DispositionNode[];
};

/** Pure: nests flat rows by `parent_id`, ordered by position then label. */
export function nest(rs: NodeRow[]): DispositionNode[] {
  const byParent = new Map<string | null, NodeRow[]>();
  for (const r of rs) byParent.set(r.parent_id, [...(byParent.get(r.parent_id) ?? []), r]);
  const build = (parent: string | null): DispositionNode[] =>
    (byParent.get(parent) ?? [])
      .sort((a, b) => a.position - b.position || a.label.localeCompare(b.label))
      .map((r) => ({
        id: r.id, code: r.code, label: r.label, position: r.position, wrapupSeconds: r.wrapup_seconds, requiredFields: r.required_fields, mapping: r.mapping,
        callback: r.callback, externalCode: r.external_code, category: r.category, children: build(r.id),
      }));
  return build(null);
}

/** Pure: which required fields still lack a value, given the submitted values and what the records already hold. */
export function missingRequired(required: string[], submitted: Record<string, unknown>, existing: (target: LinkTarget, field: string) => unknown, notes: string | undefined): string[] {
  const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  return required.filter((key) => {
    if (key === 'notes') return blank(notes) && blank(submitted.notes);
    const [target, field] = key.split('.') as [LinkTarget, string];
    return blank(submitted[key]) && blank(existing(target, field));
  });
}

const LINK_COLUMN: Record<LinkTarget, keyof CallRow> = {
  call: 'id', person: 'person_id', company: 'company_id', opportunity: 'opportunity_id', lead: 'lead_id', ticket: 'ticket_id',
};

@Injectable()
export class DispositionsService implements OnModuleInit {
  private readonly log = new Logger(DispositionsService.name);

  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
    private readonly outbox: OutboxService,
    private readonly calls: CallsService,
    private readonly connections: ConnectionsService,
    private readonly tasks: TasksService,
  ) {}

  onModuleInit(): void {
    this.calls.dispositionHandler = (tx, ctx, call, ev) => this.applyPlatformDisposition(tx, ctx, call, ev);
  }

  // ---- trees ----------------------------------------------------------------------------------------------------------

  async listTrees(ctx: RequestContext): Promise<(TreeRow & { programmeId: string | null; nodeCount: number })[]> {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<TreeRow & { n: number }>(tx, sql`select t.*, (select count(*)::int from disposition d where d.tree_id = t.id) as n from disposition_tree t order by t.name`));
    return rs.map((r) => ({ ...r, programmeId: r.programme_id, nodeCount: r.n }));
  }

  async getTree(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const t = await row<TreeRow>(tx, sql`select * from disposition_tree where id = ${id}`);
      if (!t) throw notFound('Disposition tree not found');
      const ns = await rows<NodeRow>(tx, sql`select * from disposition where tree_id = ${id}`);
      return { id: t.id, name: t.name, campaign: t.campaign, programmeId: t.programme_id, nodes: nest(ns) };
    });
  }

  async createTree(ctx: RequestContext, input: { name: string; campaign?: string | null; programmeId?: string | null }) {
    this.permissions.assertFlag(ctx, PermissionFlag.DISPOSITION_EDIT);
    const t = await this.db.withTenantTx(ctx, (tx) => row<TreeRow>(tx, sql`insert into disposition_tree (tenant_id, programme_id, name, campaign)
      values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.name}, ${input.campaign ?? null}) returning *`));
    return { id: t!.id, name: t!.name, campaign: t!.campaign, programmeId: t!.programme_id };
  }

  async updateTree(ctx: RequestContext, id: string, patch: { name?: string; campaign?: string | null; programmeId?: string | null }) {
    this.permissions.assertFlag(ctx, PermissionFlag.DISPOSITION_EDIT);
    const t = await this.db.withTenantTx(ctx, (tx) => row<TreeRow>(tx, sql`update disposition_tree set name = coalesce(${patch.name ?? null}, name),
      campaign = ${patch.campaign === undefined ? sql`campaign` : patch.campaign}, programme_id = ${patch.programmeId === undefined ? sql`programme_id` : patch.programmeId}, updated_at = now() where id = ${id} returning *`));
    if (!t) throw notFound('Disposition tree not found');
    return { id: t.id, name: t.name, campaign: t.campaign, programmeId: t.programme_id };
  }

  async deleteTree(ctx: RequestContext, id: string): Promise<void> {
    this.permissions.assertFlag(ctx, PermissionFlag.DISPOSITION_EDIT);
    const r = await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`delete from disposition_tree where id = ${id} returning id`));
    if (!r.length) throw notFound('Disposition tree not found');
  }

  /** The builder saves the whole tree at once. Codes must be unique and parents must exist and not form a cycle. */
  async replaceNodes(ctx: RequestContext, treeId: string, nodes: NodeInputT[]) {
    this.permissions.assertFlag(ctx, PermissionFlag.DISPOSITION_EDIT);
    const errors: FieldError[] = [];
    const codes = new Set<string>();
    for (const n of nodes) {
      if (codes.has(n.code)) errors.push({ field: `nodes.${n.code}`, message: 'Duplicate code' });
      codes.add(n.code);
    }
    for (const n of nodes) {
      if (n.parentCode && !codes.has(n.parentCode)) errors.push({ field: `nodes.${n.code}.parentCode`, message: `Unknown parent "${n.parentCode}"` });
      const seen = new Set<string>([n.code]);
      for (let p = n.parentCode; p; p = nodes.find((x) => x.code === p)?.parentCode) {
        if (seen.has(p)) { errors.push({ field: `nodes.${n.code}.parentCode`, message: 'Cycle in tree' }); break; }
        seen.add(p);
      }
    }
    if (errors.length) throw unprocessable('Invalid disposition tree', errors);
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from disposition_tree where id = ${treeId} for update`))) throw notFound('Disposition tree not found');
      await tx.execute(sql`delete from disposition where tree_id = ${treeId}`);
      const ids = new Map<string, string>();
      // Parents first so the foreign key is satisfied.
      const pending = [...nodes];
      while (pending.length) {
        const i = pending.findIndex((n) => !n.parentCode || ids.has(n.parentCode));
        const n = pending.splice(i, 1)[0]!;
        const r = await row<{ id: string }>(tx, sql`insert into disposition (tenant_id, tree_id, parent_id, code, label, position, wrapup_seconds, required_fields, mapping, callback, external_code, category)
          values (${ctx.tenantId}, ${treeId}, ${n.parentCode ? ids.get(n.parentCode)! : null}, ${n.code}, ${n.label}, ${n.position ?? ids.size}, ${n.wrapupSeconds}, ${JSON.stringify(n.requiredFields)}::jsonb,
                  ${JSON.stringify(n.mapping)}::jsonb, ${n.callback}, ${n.externalCode ?? null}, ${n.category ?? null}) returning id`);
        ids.set(n.code, r!.id);
      }
    });
    return this.getTree(ctx, treeId);
  }

  /** Campaign-specific tree first, then the programme's, then a tenant-wide one. */
  async treeFor(tx: Tx, programmeId: string | null, campaign: string | null): Promise<TreeRow | undefined> {
    return row<TreeRow>(tx, sql`select * from disposition_tree
      where (campaign is null or campaign = ${campaign}) and (programme_id is null or programme_id = ${programmeId}::uuid)
      order by (campaign is not null and campaign = ${campaign}) desc, (programme_id is not null) desc, created_at limit 1`);
  }

  async forCall(ctx: RequestContext, callId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<CallRow>(tx, sql`select * from call_record where id = ${callId} and deleted_at is null`);
      if (!call) throw notFound('Call not found');
      const t = await this.treeFor(tx, call.programme_id, call.campaign);
      if (!t) return { tree: null };
      const ns = await rows<NodeRow>(tx, sql`select * from disposition where tree_id = ${t.id}`);
      return { tree: { id: t.id, name: t.name, nodes: nest(ns) } };
    });
  }

  // ---- recording an outcome -----------------------------------------------------------------------------------------

  private async objectExists(ctx: RequestContext, object: string): Promise<boolean> {
    return !!(await this.metadata.index(ctx.tenantId)).object(object);
  }

  private applyValue(v: unknown): unknown {
    return v === '$now' ? new Date().toISOString() : v;
  }

  /** Writes the outcome to the call, the linked records (mapping plus the agent's field values), schedules a callback and emits events. */
  async record(ctx: RequestContext, callId: string, input: z.infer<typeof RecordInput>) {
    await this.permissions.assertObject(ctx, 'call', 'update');
    const result = await this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<CallRow>(tx, sql`select * from call_record where id = ${callId} and deleted_at is null for update`);
      if (!call) throw notFound('Call not found');
      const tree = await this.treeFor(tx, call.programme_id, call.campaign);
      const node = tree ? await row<NodeRow>(tx, sql`select * from disposition where tree_id = ${tree.id} and code = ${input.code}`) : undefined;
      if (!node) throw unprocessable(`Unknown disposition "${input.code}" for this call`);

      // Existing values of the linked records, for "already filled in" checks.
      const linked = new Map<string, Record<string, unknown>>();
      for (const t of LINK_TARGETS) {
        const id = call[LINK_COLUMN[t]] as string | null;
        if (!id || !(await this.objectExists(ctx, t))) continue;
        try { linked.set(t, await this.records.get(tx, ctx, t, id)); } catch { /* unreadable: treated as empty */ }
      }
      const missing = missingRequired(node.required_fields, input.fields, (t, f) => linked.get(t)?.[f], input.notes ?? call.notes ?? undefined);
      if (missing.length) throw unprocessable('Required fields are missing for this disposition', missing.map((m) => ({ field: m, message: 'Required for this disposition' })));

      // Agent-entered values first, then the configured mapping (the mapping wins, it is the business rule).
      const patches = new Map<LinkTarget, Record<string, unknown>>();
      for (const [key, value] of Object.entries(input.fields)) {
        const [t, f] = key.split('.') as [LinkTarget, string | undefined];
        if (!f || !LINK_TARGETS.includes(t) || t === 'call') continue;
        patches.set(t, { ...patches.get(t), [f]: value });
      }
      for (const m of node.mapping) patches.set(m.target, { ...patches.get(m.target), [m.field]: this.applyValue(m.value) });
      const applied: string[] = [];
      for (const [t, patch] of patches) {
        const id = call[LINK_COLUMN[t]] as string | null;
        if (!id || !(await this.objectExists(ctx, t))) continue;
        await this.records.update(tx, ctx, t, id, patch);
        applied.push(t);
      }

      const callbackAt = node.callback ? input.callbackAt ?? null : null;
      if (node.callback && !callbackAt) throw unprocessable('This disposition needs a callback time', [{ field: 'callbackAt', message: 'Required for this disposition' }]);
      await this.records.update(tx, ctx, 'call', callId, { dispositionCode: node.code, dispositionLabel: node.label, notes: input.notes ?? call.notes, callbackAt });
      const updated = (await row<CallRow>(tx, sql`select * from call_record where id = ${callId}`))!;
      await this.calls.timelineFor(tx, ctx, updated, 'call.dispositioned', { dispositionLabel: node.label, category: node.category });
      await this.outbox.emit(tx, ctx, {
        type: 'call.dispositioned', object: 'call', recordId: callId,
        payload: { ...this.calls.callPayload(updated), dispositionLabel: node.label, category: node.category, wrapupSeconds: node.wrapup_seconds, callbackAt, appliedTo: applied },
      });
      return { call: updated, node, callbackAt, applied };
    });

    // Post-commit: the callback task (own transaction) and the platform sync. Neither may undo the saved outcome.
    let taskId: string | null = null;
    if (result.callbackAt) {
      const c = result.call;
      const targets = (['person', 'company', 'opportunity', 'lead', 'ticket'] as const).flatMap((t) => (c[LINK_COLUMN[t]] ? [{ object: t, id: c[LINK_COLUMN[t]] as string }] : []));
      try {
        taskId = (await this.tasks.create(ctx, { title: `Call back ${c.direction === 'INBOUND' ? c.from_number : c.to_number ?? ''}`.trim(), dueAt: result.callbackAt, status: 'TODO', assigneeId: ctx.memberId, targets, reminders: [], reminderOffsetsMinutes: [0] })).id;
      } catch (e) {
        this.log.warn(`callback task failed: ${(e as Error).message}`);
      }
    }
    let providerSync: 'ok' | 'skipped' | 'failed' = 'skipped';
    const c = result.call;
    if (c.external_call_id) {
      const conn = await this.connections.resolve(ctx.tenantId, c.programme_id);
      if (conn?.provider.submitDisposition) {
        try {
          await conn.provider.submitDisposition(conn.conn, c.external_call_id, result.node.external_code ?? result.node.code, c.notes ?? undefined);
          providerSync = 'ok';
        } catch (e) {
          providerSync = 'failed';
          this.log.warn(`disposition sync to ${conn.conn.provider} failed: ${(e as Error).message}`);
        }
      }
    }
    return {
      callId, code: result.node.code, label: result.node.label, wrapupSeconds: result.node.wrapup_seconds, appliedTo: result.applied, callbackTaskId: taskId, providerSync,
    };
  }

  /** The platform reported an outcome (the agent used the dialler console). Match by external code, then by code. */
  private async applyPlatformDisposition(tx: Tx, ctx: RequestContext, call: CallRow, ev: CallProviderEvent): Promise<void> {
    if (!ev.dispositionCode) return;
    const tree = await this.treeFor(tx, call.programme_id, call.campaign);
    const node = tree ? await row<NodeRow>(tx, sql`select * from disposition where tree_id = ${tree.id} and (external_code = ${ev.dispositionCode} or code = ${ev.dispositionCode}) order by (external_code = ${ev.dispositionCode}) desc limit 1`) : undefined;
    await this.records.update(tx, ctx, 'call', call.id, { dispositionCode: node?.code ?? ev.dispositionCode, dispositionLabel: node?.label ?? ev.dispositionCode, notes: ev.notes ?? call.notes });
    for (const m of node?.mapping ?? []) {
      const id = call[LINK_COLUMN[m.target]] as string | null;
      if (id && (await this.objectExists(ctx, m.target))) await this.records.update(tx, ctx, m.target, id, { [m.field]: this.applyValue(m.value) });
    }
    const updated = (await row<CallRow>(tx, sql`select * from call_record where id = ${call.id}`))!;
    await this.calls.timelineFor(tx, ctx, updated, 'call.dispositioned', { dispositionLabel: node?.label ?? ev.dispositionCode, category: node?.category ?? null, source: 'platform' });
    await this.outbox.emit(tx, ctx, { type: 'call.dispositioned', object: 'call', recordId: call.id, payload: { ...this.calls.callPayload(updated), dispositionLabel: node?.label ?? ev.dispositionCode, category: node?.category ?? null, source: 'platform' } });
  }
}
