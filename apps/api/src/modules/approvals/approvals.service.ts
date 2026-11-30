import { Injectable, OnModuleInit } from '@nestjs/common';
import { UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, forbidden, notFound, unprocessable } from '../../core/http/problem';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { RunEngineService } from '../workflows/run-engine.service';
import { writeTimeline } from '../workflows/timeline';
import { approvalProcessSchema, evaluateFilter, type ApprovalProcess, type ApproverRef, type Filter } from '../workflows/shared';
import { canAct, decide, delegate, escalateIfDue, recall, submitForApproval, type ApprovalRequest, type ApproverResolver } from './approval-engine';
import { ModuleRef } from '@nestjs/core';

type ProcRow = { id: string; object: string; name: string; entry_criteria: Filter | null; steps: unknown };
type ReqRow = { id: string; process_id: string; object: string; record_id: string; submitter_id: string; status: string; state: ApprovalRequest; run_id: string | null; run_step_id: string | null; transition_id: string | null; created_at: unknown };

const toProcess = (p: ProcRow): ApprovalProcess => approvalProcessSchema.parse({ id: p.id, object: p.object, name: p.name, entryCriteria: p.entry_criteria ?? undefined, steps: p.steps });

@Injectable()
export class ApprovalsService implements OnModuleInit {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    // The record is locked while an approval is pending (the engine itself may still write).
    this.hooks.register({
      id: 'approval-lock', objects: '*', ops: ['update', 'delete'], order: 40,
      run: async ({ ctx, object, id, tx }) => {
        if (!id || ctx.actor.type === 'system') return;
        const pending = await row(tx, sql`select 1 from approval_request where object = ${object} and record_id = ${id} and status = 'PENDING'`);
        if (pending) throw new UnprocessableEntityException({ message: 'This record is locked while it is pending approval', errors: [{ field: '', message: 'Record is pending approval' }] });
      },
    });
  }

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  /** user -> itself; role -> members assigned the role; queue -> team members; manager -> the leads of the submitter's teams, else the workspace owner. */
  private resolver(tx: Tx): ApproverResolver {
    return async (ref: ApproverRef, submitterId: string) => {
      if (ref.type === 'user') return ref.id ? [ref.id] : [];
      if (ref.type === 'manager') {
        const leads = await rows<{ user_id: string }>(tx, sql`select distinct lead.user_id from team_member me join team_member lead on lead.team_id = me.team_id and lead.role = 'lead' where me.user_id = ${submitterId} and lead.user_id <> ${submitterId}`);
        if (leads.length) return leads.map((r) => r.user_id);
        const owner = await row<{ user_id: string }>(tx, sql`select user_id from tenant_member where status = 'active' and user_id <> ${submitterId} order by created_at asc, id asc limit 1`);
        return owner ? [owner.user_id] : [];
      }
      if (ref.type === 'role' && ref.id) {
        return (await rows<{ user_id: string }>(tx, sql`select m.user_id from role_assignment ra join tenant_member m on m.id = ra.target_id where ra.role_id = ${ref.id} and ra.target_type = 'member' and m.status = 'active'`)).map((r) => r.user_id);
      }
      if (ref.type === 'queue' && ref.id) return (await rows<{ user_id: string }>(tx, sql`select user_id from team_member where team_id = ${ref.id}`)).map((r) => r.user_id);
      return [];
    };
  }

  /* ---------- processes ---------- */

  async processes(ctx: RequestContext): Promise<ApprovalProcess[]> {
    return this.t(ctx, async (tx) => (await rows<ProcRow>(tx, sql`select id, object, name, entry_criteria, steps from approval_process where is_active order by name`)).map(toProcess));
  }

  async saveProcess(ctx: RequestContext, input: unknown, id?: string): Promise<ApprovalProcess> {
    const p = approvalProcessSchema.omit({ id: true }).safeParse(input);
    if (!p.success) throw unprocessable('Invalid approval process', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    return this.t(ctx, async (tx) => {
      const pid = id ?? uuidv7();
      await tx.execute(sql`insert into approval_process (id, tenant_id, object, name, entry_criteria, steps)
        values (${pid}, ${ctx.tenantId}, ${p.data.object}, ${p.data.name}, ${p.data.entryCriteria ? JSON.stringify(p.data.entryCriteria) : null}::jsonb, ${JSON.stringify(p.data.steps)}::jsonb)
        on conflict (id) do update set object = excluded.object, name = excluded.name, entry_criteria = excluded.entry_criteria, steps = excluded.steps, updated_at = now()`);
      return { ...p.data, id: pid };
    });
  }

  async deleteProcess(ctx: RequestContext, id: string): Promise<void> {
    await this.t(ctx, (tx) => tx.execute(sql`update approval_process set is_active = false where id = ${id}`));
  }

  /* ---------- requests ---------- */

  async submit(ctx: RequestContext, input: { object: string; recordId: string; processId: string; runId?: string; stepId?: string; transitionId?: string }): Promise<{ requestId: string }> {
    return this.t(ctx, async (tx) => {
      const proc = await row<ProcRow>(tx, sql`select id, object, name, entry_criteria, steps from approval_process where id = ${input.processId} and is_active`);
      if (!proc) throw notFound('Approval process not found');
      const process = toProcess(proc);
      if (process.object !== input.object) throw unprocessable('This process is for a different object');
      const record = await this.records.get(tx, ctx, input.object, input.recordId);
      if (await row(tx, sql`select 1 from approval_request where object = ${input.object} and record_id = ${input.recordId} and status = 'PENDING'`)) throw conflict('This record is already pending approval');
      let req: ApprovalRequest;
      try {
        req = await submitForApproval({
          id: uuidv7(), process, recordId: input.recordId, record, submitterId: ctx.userId, resolve: this.resolver(tx), now: new Date(),
          matches: (c, r) => evaluateFilter(c as Filter, r),
        });
      } catch (e) {
        throw unprocessable((e as Error).message);
      }
      await tx.execute(sql`insert into approval_request (id, tenant_id, process_id, object, record_id, submitter_id, status, state, run_id, run_step_id, transition_id)
        values (${req.id}, ${ctx.tenantId}, ${process.id}, ${input.object}, ${input.recordId}, ${ctx.userId}, 'PENDING', ${JSON.stringify(req)}::jsonb, ${input.runId ?? null}, ${input.stepId ?? null}, ${input.transitionId ?? null})`);
      await writeTimeline(tx, ctx, { name: 'approval.submitted', targetObject: input.object, targetId: input.recordId, properties: { process: process.name, requestId: req.id } });
      await this.outbox.emit(tx, ctx, { type: 'approval.submitted', object: input.object, recordId: input.recordId, payload: { requestId: req.id, processId: process.id } });
      return { requestId: req.id };
    });
  }

  /** Called by the workflow `approval` action: the run's workflow actor submits on behalf of the system. */
  submitFromRun(ctx: RequestContext, input: { object: string; recordId: string; processId: string; runId?: string; stepId?: string }): Promise<{ requestId: string }> {
    return this.submit(ctx, input);
  }

  private async loadRequest(tx: Tx, id: string): Promise<{ req: ReqRow; process: ApprovalProcess }> {
    const req = await row<ReqRow>(tx, sql`select * from approval_request where id = ${id} for update`);
    if (!req) throw notFound('Approval request not found');
    const proc = await row<ProcRow>(tx, sql`select id, object, name, entry_criteria, steps from approval_process where id = ${req.process_id}`);
    return { req, process: toProcess(proc!) };
  }

  private async save(tx: Tx, req: ApprovalRequest): Promise<void> {
    await tx.execute(sql`update approval_request set status = ${req.status}, state = ${JSON.stringify(req)}::jsonb, updated_at = now() where id = ${req.id}`);
  }

  async decide(ctx: RequestContext, id: string, decision: 'approve' | 'reject', comment?: string) {
    const outcome = await this.t(ctx, async (tx) => {
      const { req: row0, process } = await this.loadRequest(tx, id);
      if (!canAct(row0.state, ctx.userId)) throw forbidden('You cannot act on this approval');
      if (decision === 'reject' && !comment?.trim()) throw unprocessable('A comment is required to reject', [{ field: 'comment', message: 'Required' }]);
      const state = await decide({ req: row0.state, process, userId: ctx.userId, decision, comment, resolve: this.resolver(tx), now: new Date() });
      await this.save(tx, state);
      if (state.status !== 'PENDING') {
        const name = state.status === 'APPROVED' ? 'approval.approved' : 'approval.rejected';
        await writeTimeline(tx, ctx, { name, targetObject: state.object, targetId: state.recordId, properties: { process: process.name, requestId: state.id, comment: comment ?? null } });
        await this.outbox.emit(tx, ctx, { type: name, object: state.object, recordId: state.recordId, payload: { requestId: state.id, processId: process.id } });
      }
      return { state, runId: row0.run_id, stepId: row0.run_step_id };
    });
    if (outcome.state.status !== 'PENDING' && outcome.runId && outcome.stepId) {
      await this.moduleRef.get(RunEngineService, { strict: false }).resume(ctx.tenantId, outcome.runId, outcome.stepId, { decision: outcome.state.status === 'APPROVED' ? 'approved' : 'rejected', requestId: outcome.state.id });
    }
    return { id: outcome.state.id, status: outcome.state.status };
  }

  async delegateTo(ctx: RequestContext, id: string, to: string) {
    return this.t(ctx, async (tx) => {
      const { req } = await this.loadRequest(tx, id);
      try { delegate(req.state, ctx.userId, to, new Date()); } catch (e) { throw forbidden((e as Error).message); }
      await this.save(tx, req.state);
      return { id, status: req.state.status };
    });
  }

  async recallRequest(ctx: RequestContext, id: string) {
    return this.t(ctx, async (tx) => {
      const { req } = await this.loadRequest(tx, id);
      try { recall(req.state, ctx.userId, new Date()); } catch (e) { throw forbidden((e as Error).message); }
      await this.save(tx, req.state);
      await writeTimeline(tx, ctx, { name: 'approval.recalled', targetObject: req.object, targetId: req.record_id, properties: { requestId: id } });
      return { id, status: req.state.status };
    });
  }

  /** Pending approvals the current user can act on. */
  async inbox(ctx: RequestContext) {
    return this.t(ctx, async (tx) => {
      const r = await rows<ReqRow & { process_name: string }>(tx, sql`select r.*, p.name as process_name from approval_request r join approval_process p on p.id = r.process_id
        where r.status = 'PENDING' and r.state -> 'approvers' @> ${JSON.stringify([{ userId: ctx.userId, decision: 'pending' }])}::jsonb order by r.created_at`);
      return r.filter((x) => canAct(x.state, ctx.userId)).map((x) => ({
        id: x.id, processName: x.process_name, object: x.object, recordId: x.record_id, submittedAt: toIso(x.created_at), stepIndex: x.state.stepIndex,
      }));
    });
  }

  async statusFor(ctx: RequestContext, object: string, recordId: string) {
    return this.t(ctx, async (tx) => (await row<{ id: string; status: string }>(tx, sql`select id, status from approval_request where object = ${object} and record_id = ${recordId} order by created_at desc limit 1`)) ?? null);
  }

  /** Cron: escalate overdue steps (per tenant). */
  async escalateDue(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    return this.t(ctx, async (tx) => {
      const pend = await rows<ReqRow>(tx, sql`select * from approval_request where status = 'PENDING'`);
      let n = 0;
      for (const r of pend) {
        const proc = await row<ProcRow>(tx, sql`select id, object, name, entry_criteria, steps from approval_process where id = ${r.process_id}`);
        if (proc && (await escalateIfDue(r.state, toProcess(proc), this.resolver(tx), new Date()))) { await this.save(tx, r.state); n++; }
      }
      return n;
    });
  }
}
