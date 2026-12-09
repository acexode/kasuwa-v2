'use client';

import { PermissionFlag, type Filter } from '@kasuwa/shared';
import { fixtureId, ready, useCan, useFixtureRows, type FixtureQuery } from '@/lib/fixture-hook';
import { ESCALATION_RULES_FIXTURE, ROUTING_MEMBERS_FIXTURE, ROUTING_QUEUES_FIXTURE, ROUTING_RULES_FIXTURE } from './ticket-rules.fixtures';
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
  routing: FixtureQuery<RoutingRule[]>;
  escalation: FixtureQuery<EscalationRule[]>;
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

/** Phase 1: fixtures. Phase 2 maps these onto POST/PATCH/DELETE of the two rule routes (order is a PATCH of `position`). */
export function useTicketRules(): TicketRulesApi {
  const canEdit = useCan(PermissionFlag.SERVICE_ADMIN);
  const [routing, setRouting] = useFixtureRows(ROUTING_RULES_FIXTURE);
  const [escalation, setEscalation] = useFixtureRows(ESCALATION_RULES_FIXTURE);
  const renumber = (rows: RoutingRule[]) => rows.map((r, i) => ({ ...r, position: i }));
  return {
    routing: ready(routing),
    escalation: ready(escalation),
    queues: ROUTING_QUEUES_FIXTURE,
    members: ROUTING_MEMBERS_FIXTURE,
    canEdit,
    saveRouting: async (id, input) => setRouting((rows) => (id ? rows.map((r) => (r.id === id ? { ...r, ...input } : r)) : renumber([...rows, { id: fixtureId('rr'), position: rows.length, isActive: true, ...input }]))),
    setRoutingActive: async (id, on) => setRouting((rows) => rows.map((r) => (r.id === id ? { ...r, isActive: on } : r))),
    moveRouting: async (id, dir) => setRouting((rows) => { const order = reorder(rows.map((r) => r.id), id, dir); return renumber(order.map((x) => rows.find((r) => r.id === x)!)); }),
    removeRouting: async (id) => setRouting((rows) => renumber(rows.filter((r) => r.id !== id))),
    saveEscalation: async (id, input) => setEscalation((rows) => (id ? rows.map((r) => (r.id === id ? { ...r, ...input } : r)) : [...rows, { id: fixtureId('er'), isActive: true, ...input }])),
    setEscalationActive: async (id, on) => setEscalation((rows) => rows.map((r) => (r.id === id ? { ...r, isActive: on } : r))),
    removeEscalation: async (id) => setEscalation((rows) => rows.filter((r) => r.id !== id)),
  };
}
