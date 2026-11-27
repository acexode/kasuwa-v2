import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent, RecordUpdatedPayload } from '../../core/events/events.types';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { systemContext } from '../../core/request-context/request-context';
import { pgArray } from '../portal/pg';
import { ChatOpsService } from './chatops.service';

const ASSIGNEE_FIELDS = ['ownerId', 'assigneeId'];
const webBase = (): string => process.env.WEB_URL ?? 'http://localhost:3100';
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

/** Turns platform events into chat messages: assignments, approvals, SLA breaches, and (by scanning notifications) mentions. */
@Injectable()
export class ChatOpsEvents implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('ChatOpsEvents');
  private timer?: NodeJS.Timeout;
  /** tenant -> [has installs, checked at]; keeps the all-records `record.updated` subscription cheap. */
  private readonly installCache = new Map<string, { has: boolean; at: number }>();

  constructor(private readonly chat: ChatOpsService, private readonly dbs: DbService, private readonly workers: WorkerRegistry) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w48-chatops-mentions', start: () => this.start(), stop: () => this.stop() });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 20_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  onApplicationShutdown(): void {
    this.stop();
  }

  private async hasInstalls(tenantId: string): Promise<boolean> {
    const hit = this.installCache.get(tenantId);
    if (hit && Date.now() - hit.at < 30_000) return hit.has;
    const has = (await this.chat.activeInstalls(tenantId)).length > 0;
    this.installCache.set(tenantId, { has, at: Date.now() });
    return has;
  }

  /** For tests: forget cached "no installs" answers. */
  resetCache(): void {
    this.installCache.clear();
  }

  private async slug(tenantId: string): Promise<string> {
    return (await row<{ slug: string }>(this.dbs.db, sql`select slug from tenant where id = ${tenantId}`))?.slug ?? '';
  }

  /* ---------- assignments ---------- */

  @OnKasuwaEvent('record.updated')
  async onRecordUpdated(event: KasuwaEvent<RecordUpdatedPayload>): Promise<void> {
    const changed = event.payload.changedFields?.filter((f) => ASSIGNEE_FIELDS.includes(f)) ?? [];
    if (!changed.length || !event.object || !event.recordId || !(await this.hasInstalls(event.tenantId))) return;
    const ctx = systemContext(event.tenantId);
    for (const field of changed) {
      const memberId = event.payload.after?.[field];
      if (!isUuid(memberId) || memberId === event.payload.before?.[field]) continue;
      // do not tell people about assignments they made to themselves
      const actorIsSame = event.actor.type === 'user' && !!(await this.dbs.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from tenant_member where id = ${memberId} and user_id = ${event.actor.id}`)));
      if (actorIsSame) continue;
      const label = String(event.payload.after?.name ?? event.payload.after?.title ?? event.object);
      await this.chat.notify(event.tenantId, 'assignment', {
        title: `Assigned to you: ${label}`, text: `${event.actor.name ?? 'Someone'} assigned a ${event.object} to you.`,
        link: `${webBase()}/${await this.slug(event.tenantId)}/objects/${event.object}/${event.recordId}`,
      }, { eventId: `${event.id}:${field}`, subject: { object: event.object, id: event.recordId }, memberIds: [memberId] });
    }
  }

  /* ---------- approvals ---------- */

  @OnKasuwaEvent('approval.submitted')
  async onApprovalSubmitted(event: KasuwaEvent<{ requestId: string; processId: string }>): Promise<void> {
    if (!(await this.hasInstalls(event.tenantId))) return;
    const ctx = systemContext(event.tenantId);
    const req = await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string; object: string; record_id: string; state: { approvers?: { userId: string; decision: string }[]; activeApprover?: string }; process_name: string | null }>(tx, sql`
        select r.id, r.object, r.record_id, r.state, p.name as process_name from approval_request r left join approval_process p on p.id = r.process_id where r.id = ${event.payload.requestId}`);
      if (!r) return null;
      const pending = (r.state.approvers ?? []).filter((a) => a.decision === 'pending' && (!r.state.activeApprover || r.state.activeApprover === a.userId)).map((a) => a.userId);
      const members = pending.length ? await rows<{ id: string }>(tx, sql`select id from tenant_member where user_id = any(${pgArray(pending)}::uuid[]) and status = 'active'`) : [];
      return { r, memberIds: members.map((m) => m.id) };
    });
    if (!req) return;
    await this.chat.notify(event.tenantId, 'approval', {
      title: `Approval needed: ${req.r.process_name ?? req.r.object}`, text: `A ${req.r.object} is waiting for your decision.`,
      link: `${webBase()}/${await this.slug(event.tenantId)}/inbox`,
    }, {
      eventId: event.id, subject: { object: req.r.object, id: req.r.record_id }, memberIds: req.memberIds,
      dmActions: [{ id: `approve:${req.r.id}`, label: 'Approve', style: 'primary' }, { id: `reject:${req.r.id}`, label: 'Reject', style: 'danger' }],
    });
  }

  /* ---------- SLA ---------- */

  @OnKasuwaEvent(['sla.warning', 'sla.breached'])
  async onSla(event: KasuwaEvent<{ assigneeMemberId?: string; title?: string; label?: string }>): Promise<void> {
    if (!(await this.hasInstalls(event.tenantId))) return;
    const breached = event.type === 'sla.breached';
    const what = event.payload.title ?? event.payload.label ?? `${event.object ?? 'record'} ${event.recordId ?? ''}`.trim();
    const memberIds = isUuid(event.payload.assigneeMemberId) ? [event.payload.assigneeMemberId] : [];
    await this.chat.notify(event.tenantId, event.type, {
      title: breached ? `SLA breached: ${what}` : `SLA about to breach: ${what}`, text: breached ? 'The service level target was missed.' : 'The service level target is close to being missed.',
      link: event.object && event.recordId ? `${webBase()}/${await this.slug(event.tenantId)}/objects/${event.object}/${event.recordId}` : undefined,
    }, { eventId: event.id, subject: event.object && event.recordId ? { object: event.object, id: event.recordId } : undefined, memberIds });
  }

  /* ---------- mentions (from in-app notifications) ---------- */

  async tick(): Promise<void> {
    const tenants = await rows<{ tenant_id: string }>(this.dbs.ownerDb, sql`select distinct tenant_id from chatops_install where status = 'active'`);
    for (const t of tenants) {
      try {
        await this.forwardMentions(t.tenant_id);
      } catch (e) {
        this.log.error(`mention forwarding failed for ${t.tenant_id}: ${(e as Error).message}`);
      }
    }
  }

  /** Sends new `mention` notifications to the mentioned member's linked chat account. Advances a per-install watermark. */
  async forwardMentions(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    let sent = 0;
    for (const install of await this.chat.activeInstalls(tenantId)) {
      const mark = await this.dbs.withTenantTx(ctx, (tx) => row<{ last_forwarded_at: string }>(tx, sql`select last_forwarded_at from chatops_install where id = ${install.id}`));
      if (!mark) continue;
      const fresh = await this.dbs.withTenantTx(ctx, (tx) => rows<{ id: string; member_id: string; title: string; body: string; link: string | null; created_at: string; created_iso: string }>(tx, sql`
        select id, member_id, title, body, link, created_at, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_iso from notification
        where type = 'mention' and created_at > ${mark.last_forwarded_at} order by created_at limit 200`));
      for (const n of fresh) {
        const ok = await this.chat.notify(tenantId, 'mention', { title: n.title, text: n.body || 'You were mentioned.', link: n.link ? (n.link.startsWith('http') ? n.link : `${webBase()}${n.link}`) : undefined }, { eventId: `notification:${n.id}`, memberIds: [n.member_id] });
        sent += ok;
      }
      if (fresh.length) await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update chatops_install set last_forwarded_at = ${fresh[fresh.length - 1]!.created_iso}::timestamptz where id = ${install.id}`));
    }
    return sent;
  }
}
