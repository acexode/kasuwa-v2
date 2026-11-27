import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { systemContext } from '../../core/request-context/request-context';
import { RoutingService } from '../routing/routing.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import type { ActionContext, ActionHandler, TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';
import { ChannelSendService } from './send.service';

const has = (hay: unknown, needle: unknown): boolean => typeof needle !== 'string' || !needle || String(hay ?? '').toLowerCase().includes(needle.toLowerCase());

/** Workflow trigger `ext.message_received`, fed by the `message.received` outbox event this module emits for every inbound message. */
export const messageReceivedTrigger: TriggerDefinition = {
  type: 'ext.message_received',
  eventTypes: ['message.received'],
  matches: (s, e) =>
    e.type === 'message.received' && (s.channel === undefined || e.payload.channel === s.channel) && (s.channelAccountId === undefined || e.payload.channelAccountId === s.channelAccountId) &&
    has(e.payload.text, s.textContains) && (s.newConversationOnly !== true || e.payload.isNewConversation === true),
  buildPayload: (e) => ({ messageId: e.recordId, ...e.payload }),
};

const Recipient = { to: z.string().optional(), personId: z.string().uuid().optional(), channelAccountId: z.string().uuid().optional(), purpose: z.enum(['marketing', 'transactional', 'service']).default('transactional') };
const WaSettings = z.object({ ...Recipient, template: z.string().min(1), language: z.string().optional(), variables: z.array(z.string()).default([]) });
const SmsSettings = z.object({ ...Recipient, text: z.string().min(1).max(1600) });
const AssignSettings = z.object({ conversationId: z.string().uuid(), memberId: z.string().uuid().optional(), queueId: z.string().uuid().optional(), auto: z.boolean().default(false) });

@Injectable()
export class OmnichannelRegistrations implements OnModuleInit {
  constructor(private readonly engine: RunEngineService, private readonly send: ChannelSendService, private readonly routing: RoutingService) {}

  onModuleInit(): void {
    this.engine.triggers.register(messageReceivedTrigger);
    this.engine.actions.register(this.sendAction('ext.send_whatsapp_template', 'WHATSAPP'));
    this.engine.actions.register(this.sendAction('ext.send_sms', 'SMS'));
    this.engine.actions.register(this.assignAction());
    for (const [name, label, icon] of [
      ['message.received', 'Message received', 'message-circle'], ['message.sent', 'Message sent', 'send'],
    ] as const) registerTimelineActivityType({ name, label, icon });
  }

  private ctxOf(a: ActionContext) {
    return { ...systemContext(a.tenantId, { type: 'workflow', id: a.workflowId }), causation: a.state.causation };
  }

  private sendAction(type: string, channel: 'WHATSAPP' | 'SMS'): ActionHandler {
    return {
      type,
      settings: channel === 'WHATSAPP' ? WaSettings : SmsSettings,
      run: async (raw, a) => {
        const s = (channel === 'WHATSAPP' ? WaSettings : SmsSettings).parse(raw) as z.infer<typeof WaSettings> & z.infer<typeof SmsSettings>;
        const r = await this.send.send(this.ctxOf(a), {
          channel, purpose: s.purpose, to: s.to, personId: s.personId, channelAccountId: s.channelAccountId, sender: { type: 'SYSTEM' },
          ...(channel === 'WHATSAPP' ? { template: { name: s.template, language: s.language, variables: s.variables } } : { text: s.text }),
          idempotencyKey: `wf:${a.runId}:${a.step.id}`, tag: `workflow:${a.workflowId}`,
        });
        // A provider failure fails the step (so retries apply); a policy block is a normal outcome the workflow can branch on.
        if (r.status === 'FAILED') throw new Error(r.detail);
        return { kind: 'ok', output: r };
      },
    };
  }

  private assignAction(): ActionHandler {
    return {
      type: 'ext.assign_conversation',
      settings: AssignSettings,
      run: async (raw, a) => {
        const s = AssignSettings.parse(raw);
        const ctx = this.ctxOf(a);
        if (s.auto || (!s.memberId && !s.queueId)) return { kind: 'ok', output: await this.routing.route(ctx, s.conversationId) };
        const c = await this.routing.assign(ctx, s.conversationId, { memberId: s.memberId, queueId: s.queueId });
        return { kind: 'ok', output: { assigneeId: c.assignee_id, queueId: c.queue_id } };
      },
    };
  }
}
