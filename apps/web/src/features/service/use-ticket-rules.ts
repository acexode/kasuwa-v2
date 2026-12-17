'use client';

import { PermissionFlag } from '@kasuwa/shared/permission-flags';
import type { Filter } from '@kasuwa/shared';
import { api } from '@/lib/api';
import { useCan, type QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';
import { useServiceQuery } from './hooks';
import { reorder } from './rules-summary';

/** `GET /ticket-routing-rules` item (queues.service.ts `ruleView`). Rules run in `position` order; the first match wins. */
export type RoutingRule = { id: string; name: string; criteria: Filter; queueId: string; position: number; isActive: boolean };
export type RoutingRuleInput = { name: string; criteria: Filter; queueId: string; position?: number; isActive?: boolean };

/** Escalation action (service.controller.ts `action`). */
export type EscalationAction =
  | { type: 'reassign'; queueId?: string; memberId?: string }
  | { type: 'notify'; memberIds?: string[]; assignee?: boolean }
  | { type: 'raise_priority' };
export type SlaMilestone = 'first_response' | 'next_response' | 'resolution';
/** `GET /escalation-rules` item (admin.service.ts `escView`). */
export type EscalationRule = { id: string; name: string; onEvent: 'warning' | 'breach'; milestone: SlaMilestone | null; criteria: Filter; actions: EscalationAction[]; isActive: boolean };
export type EscalationRuleInput = Omit<EscalationRule, 'id' | 'isActive'> & { isActive?: boolean };

export type TicketRulesApi = {
  routing: QueryShape<RoutingRule[]>;
  escalation: QueryShape<EscalationRule[]>;
  queues: { id: string; name: string }[];
  members: { memberId: string; name: string }[];
  canEdit: boolean;
  saveRouting: (id: string | null, input: RoutingRuleInput) => Promise<void>;
  setRoutingActive: (id: string, on: boolean) => Promise<void>;
  moveRouting: (id: string, dir: -1 | 1) => Promise<void>;
  removeRouting: (id: string) => Promise<void>;
  saveEscalation: (id: string | null, input: EscalationRuleInput) => Promise<void>;
  setEscalationActive: (id: string, on: boolean) => Promise<void>;
  removeEscalation: (id: string) => Promise<void>;
};

/** `/ticket-routing-rules` and `/escalation-rules`: edits need SERVICE_ADMIN. Order is a PATCH of `position`. */
export function useTicketRules(): TicketRulesApi {
  const canEdit = useCan(PermissionFlag.SERVICE_ADMIN);
  const routing = useServiceQuery<RoutingRule[]>('/ticket-routing-rules');
  const escalation = useServiceQuery<EscalationRule[]>('/escalation-rules');
  const queues = useServiceQuery<{ id: string; name: string }[]>('/records/ticketQueue?limit=100');
  const members = useServiceQuery<{ id: string; name: string }[]>('/members/directory?limit=100');
  const run = useQuietAction(async (fn: () => Promise<unknown>) => { await fn(); }, 'service');
  const act = (fn: () => Promise<unknown>) => run.mutateAsync(fn);
  const rows = routing.data ?? [];
  return {
    routing,
    escalation,
    queues: queues.data ?? [],
    members: (members.data ?? []).map((m) => ({ memberId: m.id, name: m.name })),
    canEdit,
    saveRouting: (id, input) => act(() => (id ? api.patch(`/ticket-routing-rules/${id}`, input) : api.post('/ticket-routing-rules', { ...input, position: input.position ?? rows.length }))),
    setRoutingActive: (id, on) => act(() => api.patch(`/ticket-routing-rules/${id}`, { isActive: on })),
    moveRouting: (id, dir) => act(async () => {
      const order = reorder(rows.map((r) => r.id), id, dir);
      await Promise.all(order.map((x, i) => (rows.find((r) => r.id === x)!.position === i ? null : api.patch(`/ticket-routing-rules/${x}`, { position: i }))));
    }),
    removeRouting: (id) => act(() => api.delete(`/ticket-routing-rules/${id}`)),
    saveEscalation: (id, input) => act(() => (id ? api.patch(`/escalation-rules/${id}`, input) : api.post('/escalation-rules', input))),
    setEscalationActive: (id, on) => act(() => api.patch(`/escalation-rules/${id}`, { isActive: on })),
    removeEscalation: (id) => act(() => api.delete(`/escalation-rules/${id}`)),
  };
}
