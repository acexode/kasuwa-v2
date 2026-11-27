import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import type { KasuwaEvent, RecordUpdatedPayload } from '../../core/events/events.types';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import { unprocessable } from '../../core/http/problem';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { systemContext } from '../../core/request-context/request-context';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import type { ActionHandler, TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';
import { SurveysService } from '../surveys/surveys.service';
import { checkStatusChange, stripReplyPrefixes, ticketNumberFromSubject } from './rules';
import { SlaService, type TicketRow } from './sla.service';
import { TicketsService } from './tickets.service';
import { ServiceAdminService } from './admin.service';

const TicketCreateSettings = z.object({
  subject: z.string().min(1), description: z.string().optional(), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  contactId: z.string().uuid().optional(), requesterEmail: z.string().email().optional(), accountId: z.string().uuid().optional(), queueId: z.string().uuid().optional(),
  channel: z.string().optional(),
});

/** Workflow triggers for the SLA events, listening to the outbox events the sweep writes. */
export const serviceTriggers: TriggerDefinition[] = [
  {
    type: 'ext.sla_warning', eventTypes: ['sla.warning'],
    matches: (s, e) => e.type === 'sla.warning' && (s.kind === undefined || e.payload.kind === s.kind) && (s.priority === undefined || e.payload.priority === s.priority),
    buildPayload: (e) => ({ ticketId: e.recordId, ...e.payload }),
  },
  {
    type: 'ext.sla_breached', eventTypes: ['sla.breached'],
    matches: (s, e) => e.type === 'sla.breached' && (s.kind === undefined || e.payload.kind === s.kind) && (s.priority === undefined || e.payload.priority === s.priority),
    buildPayload: (e) => ({ ticketId: e.recordId, ...e.payload }),
  },
];

/**
 * Ties the ticket record to the rest of the module: write hook (status rules, solved/closed timestamps), the intake pipeline on
 * creation, SLA pause/resume/met on status change, survey dispatch on solve, inbound email to tickets, and workflow hooks.
 * Subscribers run at least once, so every step here is idempotent.
 */
@Injectable()
export class ServiceLifecycle implements OnModuleInit {
  private readonly log = new Logger('ServiceLifecycle');

  constructor(
    private readonly hooks: RecordWriteHookRegistry,
    private readonly db: DbService,
    private readonly tickets: TicketsService,
    private readonly sla: SlaService,
    private readonly surveys: SurveysService,
    private readonly admin: ServiceAdminService,
    private readonly engine: RunEngineService,
  ) {}

  onModuleInit(): void {
    this.hooks.register({
      id: 'w43-ticket-status', objects: ['ticket'], ops: ['update'], order: 40,
      run: ({ before, patch, system }) => {
        if (patch.status === undefined || !before) return;
        const why = checkStatusChange(before.status as string, patch.status as string);
        if (why) throw unprocessable(why, [{ field: 'status', message: why }]);
        if (patch.status === before.status) return;
        const now = new Date().toISOString();
        // Derived timestamps are set on the hook's authority so agents without field rights still get them.
        if (patch.status === 'solved') system!.solvedAt = now;
        else if (before.status === 'solved' || before.status === 'closed') system!.solvedAt = null;
        if (patch.status === 'closed') system!.closedAt = now;
      },
    });

    for (const t of serviceTriggers) this.engine.triggers.register(t);
    this.engine.actions.register(this.createAction());
    for (const [name, label, icon] of [
      ['sla.warning', 'SLA warning', 'alarm-clock'], ['sla.breached', 'SLA breached', 'siren'],
    ] as const) registerTimelineActivityType({ name, label, icon });
  }

  private createAction(): ActionHandler {
    return {
      type: 'ext.ticket_create',
      settings: TicketCreateSettings,
      run: async (raw, a) => {
        const s = TicketCreateSettings.parse(raw);
        // Workflow actors are not `system`, so object permissions come from roles: act with the full-access roles, as the engine does.
        const roleIds = await this.db.withTenantTx(systemContext(a.tenantId), async (tx) =>
          (await rows<{ id: string }>(tx, sql`select id from role where can_read_all and can_create_all and can_update_all and can_soft_delete_all and can_destroy_all`)).map((r) => r.id));
        const ctx = this.engine.runContext(a.tenantId, a.workflowId, a.state.causation, roleIds);
        const t = await this.tickets.create(ctx, s);
        return { kind: 'ok', output: { ticketId: t.id, number: t.number } };
      },
    };
  }

  @OnKasuwaEvent('record.created', { object: 'ticket' })
  async onTicketCreated(e: KasuwaEvent): Promise<void> {
    if (e.recordId) await this.tickets.intake(e.tenantId, e.recordId);
  }

  @OnKasuwaEvent('record.updated', { object: 'ticket' })
  async onTicketUpdated(e: KasuwaEvent): Promise<void> {
    const p = e.payload as RecordUpdatedPayload;
    if (!e.recordId || !p.changedFields.includes('status')) return;
    const from = p.before.status as string, to = p.after.status as string;
    if (from === to) return;
    const sys = systemContext(e.tenantId);
    await this.db.withTenantTx(sys, async (tx) => {
      const t = await row<TicketRow>(tx, sql`select * from ticket where id = ${e.recordId!}`);
      if (!t) return;
      const pauseOn = await this.pauseStatuses(tx, t.sla_policy_id);
      const wasPaused = pauseOn.includes(from), isPaused = pauseOn.includes(to);
      if (to === 'solved') await this.sla.onSolved(tx, t.id);
      else if (to === 'closed') await this.sla.cancel(tx, t.id);
      else if (from === 'solved') {
        await this.sla.onReopened(tx, t);
      } else if (isPaused && !wasPaused) await this.sla.pause(tx, t.id);
      else if (wasPaused && !isPaused) await this.sla.resume(tx, t);
      if (isPaused && from === 'solved') await this.sla.pause(tx, t.id);
    });
    if (to === 'solved') await this.surveys.onTicketSolved(e.tenantId, e.recordId).catch((err) => this.log.warn(`survey dispatch failed: ${(err as Error).message}`));
  }

  private async pauseStatuses(tx: Tx, policyId: string | null): Promise<string[]> {
    if (!policyId) return ['pending', 'on_hold'];
    return (await row<{ pause_statuses: string[] }>(tx, sql`select pause_statuses from sla_policy where id = ${policyId}`))?.pause_statuses ?? ['pending', 'on_hold'];
  }

  /** Email arriving on a channel listed in the service settings becomes a ticket, or a reply when the subject carries a ticket token. */
  @OnKasuwaEvent('email.received')
  async onEmailReceived(e: KasuwaEvent): Promise<void> {
    const channelId = e.payload.channelId as string | undefined;
    if (!e.recordId || !channelId) return;
    const sys = systemContext(e.tenantId);
    const settings = await this.admin.getSettings(sys);
    if (!settings.inboundChannelIds.includes(channelId)) return;
    const msg = await this.db.withTenantTx(sys, (tx) => row<{ subject: string | null; body_text: string | null; from_email: string | null }>(tx, sql`select subject, body_text, from_email from message where id = ${e.recordId!}`));
    if (!msg?.from_email) return;
    const subject = msg.subject ?? '(no subject)';
    const body = (msg.body_text ?? '').trim() || subject;
    const number = ticketNumberFromSubject(subject);
    if (number !== null) {
      const t = await this.db.withTenantTx(sys, (tx) => row<{ id: string }>(tx, sql`select id from ticket where number = ${number} and deleted_at is null`));
      if (t) {
        await this.tickets.customerMessage(e.tenantId, t.id, { body, channel: 'email', emailMessageId: e.recordId, authorName: msg.from_email });
        return;
      }
    }
    // Redelivery guard: one ticket per source email.
    if (await this.db.withTenantTx(sys, (tx) => row(tx, sql`select 1 from ticket_message where email_message_id = ${e.recordId!}`))) return;
    await this.tickets.create(sys, { subject: stripReplyPrefixes(subject), description: body, channel: 'email', requesterEmail: msg.from_email }, { emailMessageId: e.recordId });
  }

  /** Test hook: how many tickets await intake. */
  async pendingIntake(tenantId: string): Promise<number> {
    return this.db.withTenantTx(systemContext(tenantId), async (tx) => (await rows(tx, sql`select 1 from ticket where not intake_done and deleted_at is null`)).length);
  }
}
