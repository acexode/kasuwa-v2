'use client';

import { ready, type FixtureQuery } from '@/lib/fixture-hook';
import { ASSIGN_TARGETS_FIXTURE, SURVEYS_FIXTURE } from './ticket-actions.fixtures';

/** Who a ticket can be handed to: ticket queues (`/records/ticketQueue`) and members (`/ticket-queues/:id/members`, with their open load). */
export type AssignTargets = { queues: { id: string; name: string }[]; members: { memberId: string; name: string; openTickets: number }[] };
/** A survey an agent can send for a ticket (`GET /surveys`). */
export type SurveyOption = { id: string; name: string; kind: string };

/** `POST /tickets/:id/assign` body: set a member, a queue, or `auto` to pick the next agent from the queue. */
export type AssignInput = { memberId?: string | null; queueId?: string | null; auto?: boolean };
/** `POST /tickets/:id/split` body. The new ticket is returned. */
export type SplitInput = { messageIds: string[]; subject?: string };
export type SplitResult = { id: string; number: number; subject: string };

export type TicketActionsApi = {
  targets: FixtureQuery<AssignTargets>;
  surveys: FixtureQuery<SurveyOption[]>;
  assign: (input: AssignInput) => Promise<void>;
  split: (input: SplitInput) => Promise<SplitResult>;
  /** `POST /tickets/:id/survey/:surveyId/send`. */
  sendSurvey: (surveyId: string) => Promise<void>;
};

export function useTicketActions(ticketId: string): TicketActionsApi {
  void ticketId; // the real hook builds the /tickets/:id/... URLs from it
  return {
    targets: ready(ASSIGN_TARGETS_FIXTURE),
    surveys: ready(SURVEYS_FIXTURE),
    assign: async () => undefined,
    split: async (input) => ({ id: 'new-ticket', number: 4821, subject: input.subject ?? 'Split ticket' }),
    sendSurvey: async () => undefined,
  };
}
