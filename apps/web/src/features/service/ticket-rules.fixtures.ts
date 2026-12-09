import type { Filter } from '@kasuwa/shared';
import type { EscalationRule, RoutingRule } from './use-ticket-rules';

export const ROUTING_QUEUES_FIXTURE = [
  { id: 'q-general', name: 'General support' },
  { id: 'q-billing', name: 'Billing and payments' },
  { id: 'q-field', name: 'Field service · Lagos' },
  { id: 'q-vip', name: 'Key accounts' },
];

export const ROUTING_MEMBERS_FIXTURE = [
  { memberId: 'm-amina', name: 'Amina Yusuf' },
  { memberId: 'm-tunde', name: 'Tunde Bakare' },
  { memberId: 'm-ngozi', name: 'Ngozi Okafor' },
  { memberId: 'm-emeka', name: 'Emeka Nwosu' },
];

const f = (x: Record<string, unknown>) => x as Filter;

export const ROUTING_RULES_FIXTURE: RoutingRule[] = [
  { id: 'rr-1', name: 'Urgent WhatsApp to key accounts', criteria: f({ priority: { eq: 'urgent' }, channel: { eq: 'whatsapp' } }), queueId: 'q-vip', position: 0, isActive: true },
  { id: 'rr-2', name: 'Payment problems', criteria: f({ subject: { contains: 'payment' } }), queueId: 'q-billing', position: 1, isActive: true },
  { id: 'rr-3', name: 'Delivery incidents', criteria: f({ ticketType: { eq: 'incident' }, channel: { in: ['voice', 'sms'] } }), queueId: 'q-field', position: 2, isActive: false },
  { id: 'rr-4', name: 'Anything left on web chat', criteria: f({ channel: { eq: 'web' } }), queueId: 'q-general', position: 3, isActive: true },
];

export const ESCALATION_RULES_FIXTURE: EscalationRule[] = [
  { id: 'er-1', name: 'Warn the assignee before a first response is late', onEvent: 'warning', milestone: 'first_response', criteria: f({}), actions: [{ type: 'notify', assignee: true }], isActive: true },
  { id: 'er-2', name: 'Urgent breach goes to the lead', onEvent: 'breach', milestone: null, criteria: f({ priority: { eq: 'urgent' } }), actions: [{ type: 'reassign', queueId: 'q-vip' }, { type: 'notify', memberIds: ['m-amina', 'm-tunde'] }], isActive: true },
  { id: 'er-3', name: 'Late resolutions get more attention', onEvent: 'breach', milestone: 'resolution', criteria: f({ priority: { in: ['normal', 'high'] } }), actions: [{ type: 'raise_priority' }], isActive: false },
];

export const NO_RULES = { routing: [] as RoutingRule[], escalation: [] as EscalationRule[] };
