import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CalendarService } from '../calendar/calendar.service';
import { ComposerService, type ComposeInput } from '../messaging/composer.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import type { ActionContext, ActionHandler, TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';

const contains = (hay: unknown, needle: unknown): boolean => typeof needle !== 'string' || !needle || String(hay ?? '').toLowerCase().includes(needle.toLowerCase());

/** S6 triggers for the S5 registry. They listen to the outbox events S6 already emits. */
export const emailTriggers: TriggerDefinition[] = [
  {
    type: 'ext.email_received',
    eventTypes: ['email.received'],
    matches: (s, e) => e.type === 'email.received' && (s.channelId === undefined || e.payload.channelId === s.channelId) && contains(e.payload.from, s.fromContains) && contains(e.payload.subject, s.subjectContains),
    buildPayload: (e) => ({ messageId: e.recordId, channelId: e.payload.channelId, subject: e.payload.subject, from: e.payload.from, to: e.payload.to, personIds: e.payload.personIds ?? [] }),
  },
  {
    type: 'ext.email_sent',
    eventTypes: ['email.sent'],
    matches: (s, e) => e.type === 'email.sent' && (s.channelId === undefined || e.payload.channelId === s.channelId) && contains(e.payload.subject, s.subjectContains),
    buildPayload: (e) => ({ messageId: e.recordId, channelId: e.payload.channelId, subject: e.payload.subject, from: e.payload.from, to: e.payload.to, personIds: e.payload.personIds ?? [] }),
  },
  {
    type: 'ext.calendar_booked',
    eventTypes: ['calendar.booked'],
    matches: (s, e) => e.type === 'calendar.booked' && (s.pageId === undefined || e.payload.pageId === s.pageId),
    buildPayload: (e) => ({ bookingId: e.recordId, ...e.payload }),
  },
];

const SendSettings = z.object({
  accountId: z.string().uuid(),
  to: z.union([z.string(), z.array(z.string())]),
  cc: z.array(z.string()).optional(),
  bcc: z.array(z.string()).optional(),
  subject: z.string().min(1),
  html: z.string().optional(),
  body: z.string().optional(),
  from: z.string().optional(),
  replyToMessageId: z.string().uuid().optional(),
  trackOpens: z.boolean().optional(),
  trackClicks: z.boolean().optional(),
  fileIds: z.array(z.string().uuid()).optional(),
});

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

@Injectable()
export class CrossModuleRegistrations implements OnModuleInit {
  constructor(
    private readonly engine: RunEngineService,
    private readonly composer: ComposerService,
    private readonly db: DbService,
    // Injected so the calendar module is part of the graph before its trigger is registered.
    private readonly calendar: CalendarService,
  ) {}

  onModuleInit(): void {
    for (const t of emailTriggers) this.engine.triggers.register(t);
    this.engine.actions.register(this.emailAction('ext.email_send', false));
    this.engine.actions.register(this.emailAction('ext.email_draft', true));
    void this.calendar;

    // Rows S5 and S6 write directly now show up in the timeline's type list (filters, labels, icons).
    for (const [name, label, icon] of [
      ['approval.submitted', 'Approval requested', 'stamp'], ['approval.approved', 'Approved', 'check'], ['approval.rejected', 'Rejected', 'x'],
      ['approval.recalled', 'Approval recalled', 'undo'], ['approval.escalated', 'Approval escalated', 'arrow-up'], ['stage.changed', 'Stage changed', 'git-branch'],
      ['email.received', 'Email received', 'mail'], ['email.sent', 'Email sent', 'send'], ['calendar.booked', 'Meeting booked', 'calendar'],
    ] as const) registerTimelineActivityType({ name, label, icon });
  }

  /** Runs as the connected account's owner (or tenant-wide for shared accounts), recorded as the workflow actor. */
  private async contextFor(a: ActionContext, accountId: string): Promise<RequestContext> {
    const acc = await this.db.withTenantTx(systemContext(a.tenantId), (tx) => row<{ owner_member_id: string | null }>(tx, sql`select owner_member_id from connected_account where id = ${accountId}`));
    if (!acc) throw new Error('Connected account not found');
    return { ...systemContext(a.tenantId, { type: 'workflow', id: a.workflowId }), memberId: acc.owner_member_id, causation: a.state.causation };
  }

  private emailAction(type: string, draft: boolean): ActionHandler {
    return {
      type,
      settings: SendSettings,
      run: async (raw, a) => {
        const s = SendSettings.parse(raw);
        const to = (Array.isArray(s.to) ? s.to : [s.to]).map((x) => x.trim()).filter(Boolean);
        const html = s.html ?? `<p>${esc(s.body ?? '').replace(/\n/g, '<br>')}</p>`;
        const input: ComposeInput = {
          accountId: s.accountId, from: s.from, to, cc: s.cc, bcc: s.bcc, subject: s.subject, html, text: s.body, replyToMessageId: s.replyToMessageId,
          trackOpens: s.trackOpens, trackClicks: s.trackClicks, attachments: s.fileIds?.map((fileId) => ({ fileId })),
        };
        const ctx = await this.contextFor(a, s.accountId);
        if (draft) {
          const d = await this.composer.saveDraft(ctx, input);
          return { kind: 'ok', output: { draftId: d.id } };
        }
        const out = await this.composer.send(ctx, input);
        return { kind: 'ok', output: out };
      },
    };
  }
}
